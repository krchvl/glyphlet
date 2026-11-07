import { createWorkerError } from '@/engine/protocol';
import { isProtocolError } from '@/shared/messaging/protocol';
import type { ProtocolError } from '@/shared/messaging/protocol';
import type {
	ResolvedWorkerEngineConfig,
	WorkerProgressEvent,
	WorkerTranslateResult,
	WorkerTranslatedSegment,
	WorkerTranslatePayload,
	WorkerTranslationOptions,
} from '@/engine/protocol';

export type TranslationBatch = {
	requestId: string;
	modelIds: string[];
	segments: string[];
	options: WorkerTranslationOptions;
};

export type TranslationBatchResult = Omit<WorkerTranslatedSegment, 'index'>;

export type BatchExecutor = (batch: TranslationBatch) => Promise<TranslationBatchResult[]>;

export type QueueCallbacks = {
	onProgress: (progress: WorkerProgressEvent) => void;
};

type QueueJob = {
	requestId: string;
	payload: WorkerTranslatePayload;
	cancelled: boolean;
	resolve: (result: WorkerTranslateResult) => void;
	reject: (error: ProtocolError) => void;
};

function isCancellation(error: unknown): boolean {
	return isProtocolError(error) && error.code === 'REQUEST_CANCELLED';
}

export class TranslationQueue {
	#config: ResolvedWorkerEngineConfig;
	#executor: BatchExecutor;
	#callbacks: QueueCallbacks;
	#pending: QueueJob[] = [];
	#active: QueueJob | null = null;
	#disposed = false;
	#pumpRunning = false;

	constructor(
		config: ResolvedWorkerEngineConfig,
		executor: BatchExecutor,
		callbacks: QueueCallbacks,
	) {
		this.#config = config;
		this.#executor = executor;
		this.#callbacks = callbacks;
	}

	get pendingCount(): number {
		return this.#pending.length;
	}

	get isDisposed(): boolean {
		return this.#disposed;
	}

	isModelInUse(modelId: string): boolean {
		return (
			this.#active?.payload.modelIds.includes(modelId) === true ||
			this.#pending.some((job) => job.payload.modelIds.includes(modelId))
		);
	}

	submit(requestId: string, payload: WorkerTranslatePayload): Promise<WorkerTranslateResult> {
		if (this.#disposed) {
			return Promise.reject(
				createWorkerError('ENGINE_DISPOSED', 'The translation queue has been disposed.'),
			);
		}

		if (this.#isKnownRequest(requestId)) {
			return Promise.reject(
				createWorkerError(
					'INVALID_PAYLOAD',
					`A translation with requestId "${requestId}" is already queued or running.`,
				),
			);
		}

		if (this.#pending.length >= this.#config.queueCapacity) {
			return Promise.reject(
				createWorkerError(
					'QUEUE_FULL',
					`The pending translation queue is full (capacity: ${this.#config.queueCapacity}).`,
				),
			);
		}

		return new Promise<WorkerTranslateResult>((resolve, reject) => {
			this.#pending.push({
				requestId,
				payload,
				cancelled: false,
				resolve,
				reject,
			});
			this.#startPump();
		});
	}

	cancel(requestId: string): boolean {
		const pendingIndex = this.#pending.findIndex((job) => job.requestId === requestId);
		if (pendingIndex >= 0) {
			const [job] = this.#pending.splice(pendingIndex, 1);
			job?.reject(
				createWorkerError(
					'REQUEST_CANCELLED',
					`Translation "${requestId}" was cancelled while queued.`,
				),
			);
			return true;
		}

		if (this.#active?.requestId === requestId) {
			this.#active.cancelled = true;
			return true;
		}

		return false;
	}

	async dispose(): Promise<void> {
		if (this.#disposed) {
			return;
		}

		this.#disposed = true;

		const pendingJobs = this.#pending.splice(0, this.#pending.length);
		for (const job of pendingJobs) {
			job.reject(
				createWorkerError(
					'ENGINE_DISPOSED',
					`Translation "${job.requestId}" was aborted: the engine is being disposed.`,
				),
			);
		}

		if (this.#active) {
			this.#active.cancelled = true;
		}

		await this.#waitForPump();
	}

	#isKnownRequest(requestId: string): boolean {
		return (
			this.#active?.requestId === requestId ||
			this.#pending.some((job) => job.requestId === requestId)
		);
	}

	#startPump(): void {
		if (this.#pumpRunning) {
			return;
		}

		this.#pumpRunning = true;
		this.#pump().finally(() => {
			this.#pumpRunning = false;

			if (this.#pending.length > 0) {
				this.#startPump();
			}
		});
	}

	#waitForPump(): Promise<void> {
		if (!this.#pumpRunning) {
			return Promise.resolve();
		}

		return new Promise((resolve) => {
			const check = () => {
				if (!this.#pumpRunning) {
					resolve();
				} else {
					setTimeout(check, 0);
				}
			};
			check();
		});
	}

	async #pump(): Promise<void> {
		while (this.#pending.length > 0) {
			const job = this.#pending.shift();
			if (!job) {
				break;
			}

			if (job.cancelled) {
				job.reject(
					createWorkerError(
						'REQUEST_CANCELLED',
						`Translation "${job.requestId}" was cancelled while queued.`,
					),
				);
				continue;
			}

			this.#active = job;
			try {
				const result = await this.#executeBatches(job);
				if (!job.cancelled) {
					job.resolve({ segments: result });
				} else {
					job.reject(this.#cancellationError(job.requestId));
				}
			} catch (error) {
				if (this.#disposed && !isProtocolError(error)) {
					job.reject(this.#cancellationError(job.requestId));
				} else {
					job.reject(this.#mapJobError(job.requestId, error));
				}
			} finally {
				this.#active = null;
			}
		}
	}

	async #executeBatches(job: QueueJob): Promise<WorkerTranslatedSegment[]> {
		const { segments } = job.payload;
		const total = segments.length;
		const results: WorkerTranslatedSegment[] = new Array(total);
		const options: WorkerTranslationOptions = job.payload.options ?? {};
		const batchSize = this.#config.batchSize;
		let completed = 0;

		for (let offset = 0; offset < total; offset += batchSize) {
			if (job.cancelled || this.#disposed) {
				throw this.#cancellationError(job.requestId);
			}

			const batchSegments = segments.slice(offset, offset + batchSize);
			const batchResults = await this.#executor({
				requestId: job.requestId,
				modelIds: job.payload.modelIds,
				segments: batchSegments,
				options,
			});

			if (batchResults.length !== batchSegments.length) {
				throw createWorkerError(
					'TRANSLATION_FAILED',
					`Translation "${job.requestId}" produced ${batchResults.length} results for ${batchSegments.length} segments.`,
				);
			}

			batchResults.forEach((segmentResult, batchIndex) => {
				results[offset + batchIndex] = { ...segmentResult, index: offset + batchIndex };
			});

			completed += batchSegments.length;
			this.#callbacks.onProgress({ requestId: job.requestId, completed, total });

			const hasMoreBatches = offset + batchSize < total;
			if (hasMoreBatches) {
				await this.#yieldToEventLoop();
			}
		}

		return results;
	}

	async #yieldToEventLoop(): Promise<void> {
		await new Promise((resolve) => setTimeout(resolve, 0));
	}

	#cancellationError(requestId: string): ProtocolError {
		if (this.#disposed) {
			return createWorkerError(
				'ENGINE_DISPOSED',
				`Translation "${requestId}" was aborted: the engine is being disposed.`,
			);
		}

		return createWorkerError(
			'REQUEST_CANCELLED',
			`Translation "${requestId}" was cancelled between batches.`,
		);
	}

	#mapJobError(requestId: string, error: unknown): ProtocolError {
		if (isProtocolError(error)) {
			return error;
		}

		if (isCancellation(error)) {
			return createWorkerError('REQUEST_CANCELLED', `Translation "${requestId}" was cancelled.`);
		}

		const message = error instanceof Error ? error.message : String(error);
		return createWorkerError('TRANSLATION_FAILED', `Translation "${requestId}" failed: ${message}`);
	}
}
