import { createWorkerError, isProtocolError } from '@/engine/errors';
import type { WorkerErrorCode } from '@/engine/errors';
import {
	MODEL_FILE_ALIGNMENTS,
	MAX_MODEL_FILE_BYTES,
	MAX_MODEL_TOTAL_FILES_BYTES,
} from '@/engine/protocol';
import type {
	WorkerModelLoadPayload,
	WorkerOutboundMessage,
	WorkerRequestMap,
	WorkerRequestType,
	WorkerTranslatePayload,
	WorkerTranslateResult,
} from '@/engine/protocol';
import type { ModelFileRole } from '@/shared/engine-contracts';
import type { EngineStatusChangedEvent } from '@/shared/messaging/events';
import type { ProtocolError } from '@/shared/messaging/errors';
import { createProtocolError } from '@/shared/messaging/errors';
import type {
	EngineCancelTranslationPayload,
	EngineCancelTranslationResult,
	EngineDisposePayload,
	EngineDisposeReason,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineLoadModelPayload,
	EngineLoadModelResult,
	EngineStatus,
	EngineStatusResult,
	EngineUnloadModelPayload,
	EngineUnloadModelResult,
} from '@/shared/messaging/messages';

export type EngineModelFile = {
	role: ModelFileRole;
	data: ArrayBuffer;
};

export type EngineHost = {
	initialize: () => Promise<EngineInitializeResult>;
	dispose: (payload: EngineDisposePayload) => Promise<EngineDisposeResult>;
	loadModel: (payload: EngineLoadModelPayload) => Promise<EngineLoadModelResult>;
	unloadModel: (payload: EngineUnloadModelPayload) => Promise<EngineUnloadModelResult>;
	translate: (
		payload: WorkerTranslatePayload,
		options?: { requestId?: string },
	) => Promise<WorkerTranslateResult>;
	cancelTranslation: (
		payload: EngineCancelTranslationPayload,
	) => Promise<EngineCancelTranslationResult>;
	getStatus: () => EngineStatusResult;
	onStatusChanged: (listener: (event: EngineStatusChangedEvent) => void) => () => void;
	destroy: () => Promise<void>;
};

export type EngineHostTimeouts = {
	init: number;
	dispose: number;
	loadModel: number;
	unloadModel: number;
	translate: number;
	cancel: number;
};

export const ENGINE_HOST_WORKER_TIMEOUTS_MS: EngineHostTimeouts = {
	init: 45_000,
	dispose: 8_000,
	loadModel: 90_000,
	unloadModel: 8_000,
	translate: 55_000,
	cancel: 4_000,
};

export type EngineHostOptions = {
	workerFactory: () => Worker;
	readModelFiles?: (ref: EngineLoadModelPayload) => Promise<EngineModelFile[]>;
	timeouts?: Partial<EngineHostTimeouts>;
};

type PendingWorkerRequest = {
	requestType: WorkerRequestType;
	resolve: (data: unknown) => void;
	reject: (error: ProtocolError) => void;
};

type TimedOutLoad = {
	modelId: string;
	revision: string;
};

type ActiveWorker = {
	worker: Worker;
	pending: Map<string, PendingWorkerRequest>;
	// Loads whose host-side deadline has expired: the worker keeps executing them, so
	// a late response is reconciled into the loaded-model tracking instead of being
	// dropped as unknown.
	lateResponses: Map<string, TimedOutLoad>;
};

export function createEngineHost(options: EngineHostOptions): EngineHost {
	const timeouts = { ...ENGINE_HOST_WORKER_TIMEOUTS_MS, ...options.timeouts };

	let state: EngineStatus = 'uninitialized';
	let destroyed = false;
	let activeWorker: ActiveWorker | null = null;
	let queueTail: Promise<void> = Promise.resolve();
	let joinableInitialize: Promise<EngineInitializeResult> | null = null;

	const loadedModels = new Map<string, string>();
	const modelLoadLocks = new Map<string, Promise<unknown>>();

	const statusListeners = new Set<(event: EngineStatusChangedEvent) => void>();

	function initialize(): Promise<EngineInitializeResult> {
		if (destroyed) {
			return Promise.reject(createDisposedError());
		}

		if (joinableInitialize) {
			return joinableInitialize;
		}

		const operation = enqueueOperation(() => runInitialize());
		joinableInitialize = operation;

		void operation.then(
			() => {
				if (joinableInitialize === operation) {
					joinableInitialize = null;
				}
			},
			() => {
				if (joinableInitialize === operation) {
					joinableInitialize = null;
				}
			},
		);

		return operation;
	}

	function dispose(payload: EngineDisposePayload): Promise<EngineDisposeResult> {
		if (destroyed) {
			return Promise.reject(createDisposedError());
		}

		// A submitted dispose is a barrier: later initialize calls must form their own
		// queue entry instead of joining an initialization that is still pending.
		joinableInitialize = null;

		return enqueueOperation(() => runDispose(payload.reason ?? 'shutdown'));
	}

	function getStatus(): EngineStatusResult {
		return { status: state, loadedModelIds: [...loadedModels.keys()] };
	}

	function requireReadyWorker(): ActiveWorker {
		if (destroyed) {
			throw createDisposedError();
		}

		if (state !== 'ready' || !activeWorker) {
			throw createProtocolError(
				'ENGINE_NOT_READY',
				`The engine is not ready for model operations (state: ${state}).`,
				{ retryable: true },
			);
		}

		return activeWorker;
	}

	async function loadModel(payload: EngineLoadModelPayload): Promise<EngineLoadModelResult> {
		const active = requireReadyWorker();

		if (!options.readModelFiles) {
			throw createProtocolError(
				'MODEL_LOAD_FAILED',
				'The engine host was created without a model file reader.',
				{ details: { modelId: payload.modelId, revision: payload.revision }, retryable: false },
			);
		}

		if (loadedModels.get(payload.modelId) === payload.revision) {
			return { modelId: payload.modelId, reused: true };
		}

		return withLoadLock(payload.modelId, () => runLoadModel(payload, active));
	}

	async function runLoadModel(
		payload: EngineLoadModelPayload,
		active: ActiveWorker,
	): Promise<EngineLoadModelResult> {
		// A concurrent load of the same model may have completed while this call waited
		// for the per-model lock; it must reuse the model instead of unloading it from
		// under the translation that triggered the load.
		if (loadedModels.get(payload.modelId) === payload.revision) {
			return { modelId: payload.modelId, reused: true };
		}

		requireStillActiveWorker(active);

		const files = await options.readModelFiles!(payload);

		requireStillActiveWorker(active);

		const workerPayload = buildWorkerLoadPayload(payload, files);

		await sendWorkerRequest(
			active,
			'unloadModel',
			{ modelId: payload.modelId },
			timeouts.unloadModel,
			'ENGINE_NOT_READY',
		);
		loadedModels.delete(payload.modelId);

		const transfer = workerPayload.files.map((file) => file.data);

		try {
			await sendWorkerRequest(
				active,
				'loadModel',
				workerPayload,
				timeouts.loadModel,
				'MODEL_LOAD_FAILED',
				undefined,
				transfer,
				(requestId) => {
					active.lateResponses.set(requestId, {
						modelId: payload.modelId,
						revision: payload.revision,
					});
				},
			);
		} catch (error) {
			loadedModels.delete(payload.modelId);
			throw error;
		}

		loadedModels.set(payload.modelId, payload.revision);

		return { modelId: payload.modelId, reused: false };
	}

	function requireStillActiveWorker(active: ActiveWorker): void {
		if (activeWorker !== active || state !== 'ready') {
			throw createProtocolError('ENGINE_NOT_READY', 'The engine was stopped while loading.', {
				retryable: true,
			});
		}
	}

	// Loads of one model are single-flight: the lock spans the file read and the
	// worker exchange, so a concurrent caller waits and reuses the completed load
	// instead of racing it with an unload.
	function withLoadLock<T>(modelId: string, task: () => Promise<T>): Promise<T> {
		const previous = modelLoadLocks.get(modelId) ?? Promise.resolve();
		const run = previous.then(task, task);

		modelLoadLocks.set(
			modelId,
			run.then(
				() => undefined,
				() => undefined,
			),
		);

		return run;
	}

	async function unloadModel(payload: EngineUnloadModelPayload): Promise<EngineUnloadModelResult> {
		const active = requireReadyWorker();

		const result = await sendWorkerRequest(
			active,
			'unloadModel',
			payload,
			timeouts.unloadModel,
			'ENGINE_NOT_READY',
		);

		// unloaded:false means the worker never knew the model; the host stops tracking it either way.
		loadedModels.delete(payload.modelId);

		return result;
	}

	async function translate(
		payload: WorkerTranslatePayload,
		options?: { requestId?: string },
	): Promise<WorkerTranslateResult> {
		const active = requireReadyWorker();

		return sendWorkerRequest(
			active,
			'translate',
			payload,
			timeouts.translate,
			'ENGINE_NOT_READY',
			options?.requestId,
		);
	}

	async function cancelTranslation(
		payload: EngineCancelTranslationPayload,
	): Promise<EngineCancelTranslationResult> {
		if (destroyed) {
			throw createDisposedError();
		}

		if (state !== 'ready' || !activeWorker) {
			return { cancelled: false };
		}

		return sendWorkerRequest(activeWorker, 'cancel', payload, timeouts.cancel, 'ENGINE_NOT_READY');
	}

	function onStatusChanged(listener: (event: EngineStatusChangedEvent) => void): () => void {
		statusListeners.add(listener);

		return () => {
			statusListeners.delete(listener);
		};
	}

	async function destroy(): Promise<void> {
		if (destroyed) {
			await queueTail;
			return;
		}

		destroyed = true;
		joinableInitialize = null;
		statusListeners.clear();
		loadedModels.clear();
		setStatus('uninitialized');

		const active = activeWorker;
		activeWorker = null;
		settlePendingRequests(active, createDisposedError());
		active?.worker.terminate();

		await queueTail;
	}

	function enqueueOperation<T>(operation: () => Promise<T>): Promise<T> {
		const result = queueTail.then(operation, operation);
		queueTail = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	async function runInitialize(): Promise<EngineInitializeResult> {
		if (destroyed) {
			throw createDisposedError();
		}

		if (state === 'ready') {
			return { initialized: true, loadedModelIds: [...loadedModels.keys()] };
		}

		if (state !== 'uninitialized' && state !== 'error') {
			throw createProtocolError(
				'INTERNAL_ERROR',
				`Unexpected engine state for initialization: ${state}.`,
			);
		}

		// A worker from a previous failed run is never reused: recovery always
		// starts from a fresh worker (bergamot.md §8.3).
		const previousWorker = activeWorker;
		activeWorker = null;
		loadedModels.clear();
		if (previousWorker) {
			settlePendingRequests(previousWorker, createDisposedError());
			previousWorker.worker.terminate();
		}

		setStatus('initializing');

		let worker: Worker;
		try {
			worker = options.workerFactory();
		} catch (error) {
			setStatus('error');
			throw createWorkerError(
				'ENGINE_INITIALIZATION_FAILED',
				`Failed to create the engine worker: ${describeError(error)}`,
			);
		}

		const active: ActiveWorker = {
			worker,
			pending: new Map(),
			lateResponses: new Map(),
		};
		attachWorkerHandlers(active);
		activeWorker = active;

		try {
			await sendWorkerRequest(active, 'init', {}, timeouts.init, 'ENGINE_INITIALIZATION_FAILED');
		} catch (error) {
			terminateWorker(active);
			if (!destroyed) {
				if (activeWorker === active) {
					activeWorker = null;
				}
				setStatus('error');
			}
			throw isProtocolError(error) ? error : describeUnknownError(error);
		}

		if (!destroyed && activeWorker === active) {
			setStatus('ready');
		}

		return { initialized: true, loadedModelIds: [] };
	}

	async function runDispose(reason: EngineDisposeReason): Promise<EngineDisposeResult> {
		if (destroyed) {
			throw createDisposedError();
		}

		if (state === 'uninitialized' || state === 'error') {
			return { disposed: true };
		}

		if (state !== 'ready') {
			throw createProtocolError(
				'INTERNAL_ERROR',
				`Unexpected engine state for disposal: ${state}.`,
			);
		}

		const active = activeWorker;
		setStatus('disposing');

		if (!active) {
			if (!destroyed) {
				loadedModels.clear();
				setStatus('uninitialized');
			}
			return { disposed: true };
		}

		try {
			await sendWorkerRequest(active, 'dispose', { reason }, timeouts.dispose, 'ENGINE_DISPOSED');
		} catch {
			// The worker is no longer trusted after a failed graceful dispose, so
			// disposed:true means the host no longer considers the worker live.
			terminateWorker(active);
			if (!destroyed) {
				if (activeWorker === active) {
					activeWorker = null;
				}
				loadedModels.clear();
				setStatus('uninitialized');
			}
			return { disposed: true };
		}

		terminateWorker(active);
		settlePendingRequests(active, createDisposedError());
		if (activeWorker === active) {
			activeWorker = null;
		}
		if (!destroyed) {
			loadedModels.clear();
			setStatus('uninitialized');
		}

		return { disposed: true };
	}

	function attachWorkerHandlers(active: ActiveWorker): void {
		active.worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
			if (activeWorker !== active) {
				return;
			}

			handleWorkerMessage(active, event.data);
		};

		active.worker.onerror = (event) => {
			handleWorkerFailure(
				active,
				createProtocolError('INTERNAL_ERROR', `The engine worker crashed: ${event.message}`),
			);
		};

		active.worker.onmessageerror = () => {
			handleWorkerFailure(
				active,
				createProtocolError(
					'INTERNAL_ERROR',
					'The engine worker produced a message that could not be deserialized.',
				),
			);
		};
	}

	function handleWorkerMessage(active: ActiveWorker, data: unknown): void {
		if (!isWorkerOutboundShape(data)) {
			return;
		}

		if (data.type === 'event') {
			if (data.event === 'stateChanged' && data.payload.state === 'error') {
				handleWorkerFailure(
					active,
					data.payload.error ??
						createProtocolError('INTERNAL_ERROR', 'The engine runtime reported a fatal failure.'),
				);
			}

			return;
		}

		const pending = active.pending.get(data.requestId);

		if (!pending) {
			const timedOutLoad = active.lateResponses.get(data.requestId);

			if (timedOutLoad && data.requestType === 'loadModel') {
				active.lateResponses.delete(data.requestId);

				if (data.result.success) {
					loadedModels.set(timedOutLoad.modelId, timedOutLoad.revision);
				}
			}

			return;
		}

		if (pending.requestType !== data.requestType) {
			return;
		}

		active.pending.delete(data.requestId);

		if (data.result.success) {
			pending.resolve(data.result.data);
		} else {
			pending.reject(data.result.error);
		}
	}

	function handleWorkerFailure(active: ActiveWorker, error: ProtocolError): void {
		if (activeWorker !== active) {
			return;
		}

		settlePendingRequests(active, error);
		terminateWorker(active);

		if (!destroyed) {
			activeWorker = null;
			loadedModels.clear();

			// A dispose in flight still resolves its own forced termination as uninitialized.
			setStatus('error');
		}
	}

	function sendWorkerRequest<T extends WorkerRequestType>(
		active: ActiveWorker,
		type: T,
		payload: WorkerRequestMap[T]['payload'],
		timeoutMs: number,
		deliveryFailureCode: WorkerErrorCode,
		requestId?: string,
		transfer?: Transferable[],
		onTimeout?: (requestId: string) => void,
	): Promise<WorkerRequestMap[T]['result']> {
		return new Promise((resolve, reject) => {
			const requestIdValue = requestId ?? crypto.randomUUID();
			const timeoutId = setTimeout(() => {
				active.pending.delete(requestIdValue);
				onTimeout?.(requestIdValue);
				reject(
					createProtocolError(
						'REQUEST_TIMEOUT',
						`The engine worker did not answer the ${type} request within ${timeoutMs} ms.`,
					),
				);
			}, timeoutMs);

			active.pending.set(requestIdValue, {
				requestType: type,
				resolve: (data: unknown) => {
					clearTimeout(timeoutId);
					resolve(data as WorkerRequestMap[T]['result']);
				},
				reject: (error: ProtocolError) => {
					clearTimeout(timeoutId);
					reject(error);
				},
			});

			try {
				active.worker.postMessage({ type, requestId: requestIdValue, payload }, transfer ?? []);
			} catch (error) {
				active.pending.delete(requestIdValue);
				clearTimeout(timeoutId);
				reject(
					createWorkerError(
						deliveryFailureCode,
						`Failed to deliver the ${type} request to the engine worker: ${describeError(error)}`,
					),
				);
			}
		});
	}

	function buildWorkerLoadPayload(
		payload: EngineLoadModelPayload,
		files: EngineModelFile[],
	): WorkerModelLoadPayload {
		let totalBytes = 0;

		for (const file of files) {
			if (file.data.byteLength > MAX_MODEL_FILE_BYTES) {
				throw createProtocolError(
					'MODEL_LOAD_FAILED',
					`The "${file.role}" file of model "${payload.modelId}" exceeds the ${MAX_MODEL_FILE_BYTES} byte limit.`,
					{ details: { modelId: payload.modelId, revision: payload.revision }, retryable: false },
				);
			}

			totalBytes += file.data.byteLength;
		}

		if (totalBytes > MAX_MODEL_TOTAL_FILES_BYTES) {
			throw createProtocolError(
				'MODEL_LOAD_FAILED',
				`The files of model "${payload.modelId}" exceed the ${MAX_MODEL_TOTAL_FILES_BYTES} byte total limit.`,
				{ details: { modelId: payload.modelId, revision: payload.revision }, retryable: false },
			);
		}

		return {
			modelId: payload.modelId,
			sourceLanguage: payload.sourceLanguage,
			targetLanguage: payload.targetLanguage,
			files: files.map((file) => ({
				role: file.role,
				data: file.data,
				alignment: MODEL_FILE_ALIGNMENTS[file.role],
			})),
		};
	}

	function terminateWorker(active: ActiveWorker): void {
		active.worker.terminate();
	}

	function settlePendingRequests(active: ActiveWorker | null, error: ProtocolError): boolean {
		if (!active || active.pending.size === 0) {
			return false;
		}

		const pendingRequests = [...active.pending.values()];
		active.pending.clear();

		for (const pendingRequest of pendingRequests) {
			pendingRequest.reject(error);
		}

		return true;
	}

	function setStatus(next: EngineStatus): void {
		if (state === next) {
			return;
		}

		state = next;
		notifyStatusListeners();
	}

	function notifyStatusListeners(): void {
		const event: EngineStatusChangedEvent = {
			status: state,
			loadedModelIds: [...loadedModels.keys()],
		};

		for (const listener of [...statusListeners]) {
			try {
				listener(event);
			} catch {
				// A failing listener must not affect the state machine or other listeners.
			}
		}
	}

	return {
		initialize,
		dispose,
		loadModel,
		unloadModel,
		translate,
		cancelTranslation,
		getStatus,
		onStatusChanged,
		destroy,
	};
}

function isWorkerOutboundShape(data: unknown): data is WorkerOutboundMessage {
	if (typeof data !== 'object' || data === null) {
		return false;
	}

	const candidate = data as Record<string, unknown>;

	if (candidate.type === 'event') {
		return (
			(candidate.event === 'progress' || candidate.event === 'stateChanged') &&
			typeof candidate.payload === 'object' &&
			candidate.payload !== null
		);
	}

	if (candidate.type !== 'response') {
		return false;
	}

	if (
		typeof candidate.requestId !== 'string' ||
		!isWorkerRequestType(candidate.requestType) ||
		typeof candidate.result !== 'object' ||
		candidate.result === null
	) {
		return false;
	}

	const result = candidate.result as Record<string, unknown>;

	if (typeof result.success !== 'boolean') {
		return false;
	}

	// Successful worker results are objects; failures carry a protocol error.
	if (result.success) {
		return typeof result.data === 'object' && result.data !== null;
	}

	return (
		typeof result.error === 'object' &&
		result.error !== null &&
		typeof (result.error as Record<string, unknown>).code === 'string' &&
		typeof (result.error as Record<string, unknown>).message === 'string'
	);
}

function isWorkerRequestType(value: unknown): value is WorkerRequestType {
	return (
		value === 'init' ||
		value === 'loadModel' ||
		value === 'unloadModel' ||
		value === 'translate' ||
		value === 'cancel' ||
		value === 'dispose'
	);
}

function createDisposedError(): ProtocolError {
	return createProtocolError('ENGINE_DISPOSED', 'The engine host has been destroyed.');
}

function describeUnknownError(error: unknown): ProtocolError {
	return createWorkerError('ENGINE_INITIALIZATION_FAILED', describeError(error));
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
