import { createWorkerError, isProtocolError } from '@/engine/errors';
import type { ProtocolError } from '@/shared/messaging/errors';
import type { Result } from '@/shared/messaging/protocol';
import { resolveWorkerEngineConfig } from '@/engine/protocol';
import type {
	ResolvedWorkerEngineConfig,
	WorkerModelLoadResult,
	WorkerOutboundMessage,
	WorkerRequest,
	WorkerRequestMap,
	WorkerRequestType,
	WorkerTranslateResult,
} from '@/engine/protocol';
import { validateWorkerRequest } from '@/engine/schemas';
import { EngineRuntime } from './engine-runtime';
import type { EngineRuntimeDeps } from './engine-runtime';
import type { BergamotBlockingService, BergamotVectorResponse } from './bergamot-module';
import { ModelRegistry } from './model-registry';
import { TranslationQueue } from './translation-queue';
import type { TranslationBatchResult } from './translation-queue';

export type EngineWorkerHost = {
	postMessage: (message: WorkerOutboundMessage, transfer?: Transferable[]) => void;
};

function postResult<T extends WorkerRequestType>(
	host: EngineWorkerHost,
	requestType: T,
	requestId: string,
	result: Result<WorkerRequestMap[T]['result']>,
): void {
	const message: WorkerOutboundMessage = {
		type: 'response',
		requestId,
		requestType,
		result,
	} as WorkerOutboundMessage;
	host.postMessage(message);
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class BergamotWorkerController {
	#host: EngineWorkerHost;
	#runtime: EngineRuntime;
	#registry: ModelRegistry | null = null;
	#service: BergamotBlockingService | null = null;
	#queue: TranslationQueue | null = null;
	#config: ResolvedWorkerEngineConfig | null = null;
	#operations: Promise<void> = Promise.resolve();
	#teardownPromise: Promise<void> | null = null;

	constructor(host: EngineWorkerHost, runtimeDeps?: Partial<EngineRuntimeDeps>) {
		this.#host = host;
		this.#runtime = new EngineRuntime(runtimeDeps, (error) => {
			this.#handleFatalError(error);
		});
	}

	handleMessage(data: unknown): void {
		const config = this.#config ?? resolveWorkerEngineConfig();
		const validated = validateWorkerRequest(data, config);

		if (!validated.success) {
			const requestId =
				typeof data === 'object' &&
				data !== null &&
				typeof (data as { requestId?: unknown }).requestId === 'string'
					? (data as { requestId: string }).requestId
					: '';
			const requestType =
				typeof data === 'object' &&
				data !== null &&
				typeof (data as { type?: unknown }).type === 'string'
					? ((data as { type: string }).type as WorkerRequestType)
					: 'init';
			postResult(this.#host, requestType, requestId, validated);
			return;
		}

		void this.#handleRequest(validated.data);
	}

	async #handleRequest(request: WorkerRequest): Promise<void> {
		switch (request.type) {
			case 'init':
				await this.#runSerialized(() => this.#handleInit(request));
				break;
			case 'loadModel':
				await this.#runSerialized(() => this.#handleLoadModel(request));
				break;
			case 'unloadModel':
				await this.#runSerialized(() => this.#handleUnloadModel(request));
				break;
			case 'translate':
				await this.#handleTranslate(request);
				break;
			case 'cancel':
				this.#handleCancel(request);
				break;
			case 'dispose':
				await this.#runSerialized(() => this.#handleDispose(request));
				break;
		}
	}

	#runSerialized(operation: () => Promise<void> | void): Promise<void> {
		const result = this.#operations.then(operation, operation);
		this.#operations = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	async #handleInit(request: Extract<WorkerRequest, { type: 'init' }>): Promise<void> {
		if (this.#runtime.state !== 'uninitialized') {
			postResult(this.#host, 'init', request.requestId, {
				success: false,
				error: createWorkerError(
					'INVALID_PAYLOAD',
					`The engine worker has already been initialized (state: ${this.#runtime.state}).`,
				),
			});
			return;
		}

		this.#config = resolveWorkerEngineConfig(request.payload.config);

		try {
			await this.#runtime.initialize();
			const module = this.#runtime.module;
			this.#registry = new ModelRegistry(module);
			this.#service = new module.BlockingService({ cacheSize: 0 });
			this.#queue = new TranslationQueue(this.#config, (batch) => this.#executeBatch(batch), {
				onProgress: (progress) => {
					this.#post({ type: 'event', event: 'progress', payload: progress });
				},
			});

			postResult(this.#host, 'init', request.requestId, {
				success: true,
				data: { status: 'ready' },
			});
		} catch (error) {
			const protocolError = isProtocolError(error)
				? error
				: createWorkerError('ENGINE_INITIALIZATION_FAILED', describeError(error));
			postResult(this.#host, 'init', request.requestId, {
				success: false,
				error: protocolError,
			});
		}
	}

	async #handleLoadModel(request: Extract<WorkerRequest, { type: 'loadModel' }>): Promise<void> {
		if (!this.#assertReady('loadModel', request.requestId)) {
			return;
		}

		try {
			const outcome = await this.#registry!.load(request.payload);
			const result: WorkerModelLoadResult = { modelId: outcome.modelId, reused: outcome.reused };
			postResult(this.#host, 'loadModel', request.requestId, { success: true, data: result });
		} catch (error) {
			postResult(this.#host, 'loadModel', request.requestId, {
				success: false,
				error: isProtocolError(error)
					? error
					: createWorkerError('MODEL_LOAD_FAILED', describeError(error)),
			});
		}
	}

	#handleUnloadModel(request: Extract<WorkerRequest, { type: 'unloadModel' }>): void {
		if (!this.#assertReady('unloadModel', request.requestId)) {
			return;
		}

		if (this.#queue?.isModelInUse(request.payload.modelId)) {
			postResult(this.#host, 'unloadModel', request.requestId, {
				success: false,
				error: createWorkerError(
					'RESOURCE_UNAVAILABLE',
					`Model "${request.payload.modelId}" is used by an active or queued translation and cannot be unloaded right now.`,
				),
			});
			return;
		}

		try {
			const unloaded = this.#registry!.unload(request.payload.modelId);
			postResult(this.#host, 'unloadModel', request.requestId, {
				success: true,
				data: { unloaded },
			});
		} catch (error) {
			postResult(this.#host, 'unloadModel', request.requestId, {
				success: false,
				error: isProtocolError(error)
					? error
					: createWorkerError('INTERNAL_ERROR', describeError(error)),
			});
		}
	}

	async #handleTranslate(request: Extract<WorkerRequest, { type: 'translate' }>): Promise<void> {
		if (!this.#assertReady('translate', request.requestId) || !this.#queue) {
			return;
		}

		if (request.payload.modelIds.length > 1) {
			// TODO: Support pivot translation via BlockingService.translateViaPivoting once
			// two-model routes are required by the page translation pipeline.
			postResult(this.#host, 'translate', request.requestId, {
				success: false,
				error: createWorkerError(
					'INVALID_PAYLOAD',
					'Pivot translation is not supported yet; exactly one modelId is required.',
				),
			});
			return;
		}

		const missingModelId = request.payload.modelIds.find(
			(modelId) => !this.#registry!.has(modelId),
		);
		if (missingModelId !== undefined) {
			postResult(this.#host, 'translate', request.requestId, {
				success: false,
				error: createWorkerError('MODEL_NOT_FOUND', `Model "${missingModelId}" is not loaded.`),
			});
			return;
		}

		try {
			const result: WorkerTranslateResult = await this.#queue.submit(
				request.requestId,
				request.payload,
			);
			postResult(this.#host, 'translate', request.requestId, { success: true, data: result });
		} catch (error) {
			postResult(this.#host, 'translate', request.requestId, {
				success: false,
				error: isProtocolError(error)
					? error
					: createWorkerError('TRANSLATION_FAILED', describeError(error)),
			});
		}
	}

	#handleCancel(request: Extract<WorkerRequest, { type: 'cancel' }>): void {
		const cancelled = this.#queue?.cancel(request.payload.targetRequestId) ?? false;
		postResult(this.#host, 'cancel', request.requestId, {
			success: true,
			data: { cancelled },
		});
	}

	async #handleDispose(request: Extract<WorkerRequest, { type: 'dispose' }>): Promise<void> {
		if (this.#runtime.state === 'disposed') {
			postResult(this.#host, 'dispose', request.requestId, {
				success: true,
				data: { disposed: true },
			});
			return;
		}

		try {
			await this.#teardown();
		} catch (error) {
			postResult(this.#host, 'dispose', request.requestId, {
				success: false,
				error: isProtocolError(error)
					? error
					: createWorkerError('INTERNAL_ERROR', describeError(error)),
			});
			return;
		}

		postResult(this.#host, 'dispose', request.requestId, {
			success: true,
			data: { disposed: true },
		});
	}

	#teardown(): Promise<void> {
		// A single shared teardown: a dispose request arriving while a fatal-failure teardown
		// is still running must await it instead of starting a second cleanup pass.
		this.#teardownPromise ??= this.#runTeardown();
		return this.#teardownPromise;
	}

	async #runTeardown(): Promise<void> {
		const failures: string[] = [];

		try {
			await this.#queue?.dispose();
		} catch (error) {
			failures.push(`queue disposal failed: ${describeError(error)}`);
		} finally {
			this.#queue = null;
		}

		try {
			this.#registry?.disposeAll();
		} catch (error) {
			failures.push(`model cleanup failed: ${describeError(error)}`);
		} finally {
			this.#registry = null;
		}

		try {
			this.#service?.delete();
		} catch (error) {
			failures.push(`service cleanup failed: ${describeError(error)}`);
		} finally {
			this.#service = null;
		}

		try {
			await this.#runtime.dispose();
		} catch (error) {
			failures.push(`runtime disposal failed: ${describeError(error)}`);
		}

		if (failures.length > 0) {
			throw createWorkerError(
				'INTERNAL_ERROR',
				`Engine teardown incomplete: ${failures.join('; ')}.`,
			);
		}
	}

	#assertReady(operation: WorkerRequestType, requestId: string): boolean {
		if (this.#runtime.state !== 'ready' || !this.#registry) {
			postResult(this.#host, operation, requestId, {
				success: false,
				error: createWorkerError(
					'ENGINE_NOT_READY',
					`The engine is not ready for "${operation}" (state: ${this.#runtime.state}).`,
				),
			});
			return false;
		}

		return true;
	}

	#handleFatalError(error: ProtocolError): void {
		this.#post({ type: 'event', event: 'stateChanged', payload: { state: 'error', error } });

		// The WASM runtime is corrupt after an abort; run the same ordered teardown as a
		// graceful dispose, tolerating failures of individual cleanup steps.
		void this.#teardown().catch(() => {});
	}

	#post(message: WorkerOutboundMessage): void {
		this.#host.postMessage(message);
	}

	async #executeBatch(batch: {
		requestId: string;
		modelIds: string[];
		segments: string[];
		options: { html?: boolean; alignment?: boolean };
	}): Promise<TranslationBatchResult[]> {
		const module = this.#runtime.module;
		const service = this.#service;
		const registry = this.#registry;
		if (!service || !registry) {
			throw createWorkerError('ENGINE_NOT_READY', 'The engine service is not available.');
		}

		const modelId = batch.modelIds[0];
		if (modelId === undefined) {
			throw createWorkerError('INVALID_PAYLOAD', 'No model was provided for translation.');
		}

		const model = registry.getTranslationModel(modelId);
		if (!model) {
			throw createWorkerError('MODEL_NOT_FOUND', `Model "${modelId}" is not loaded.`);
		}

		const messages = new module.VectorString();
		const options = new module.VectorResponseOptions();
		try {
			for (const segment of batch.segments) {
				messages.push_back(segment);
			}

			for (let i = 0; i < batch.segments.length; i++) {
				options.push_back({
					qualityScores: false,
					alignment: batch.options.alignment ?? false,
					html: batch.options.html ?? false,
				});
			}

			const responses = service.translate(model, messages, options);
			try {
				return this.#extractResults(responses);
			} finally {
				responses.delete();
			}
		} finally {
			messages.delete();
			options.delete();
		}
	}

	#extractResults(responses: BergamotVectorResponse): TranslationBatchResult[] {
		const segments: TranslationBatchResult[] = [];

		for (let i = 0; i < responses.size(); i++) {
			const response = responses.get(i);
			const text = response.getTranslatedText();
			const sentences = [];
			for (let s = 0; s < response.size(); s++) {
				const source = response.getSourceSentence(s);
				const target = response.getTranslatedSentence(s);
				sentences.push({
					source: { begin: source.begin, end: source.end },
					target: { begin: target.begin, end: target.end },
				});
			}

			segments.push({ text, sentences });
		}

		return segments;
	}
}
