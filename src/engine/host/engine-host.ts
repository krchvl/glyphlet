import { createWorkerError, isProtocolError } from '@/engine/errors';
import type { WorkerErrorCode } from '@/engine/errors';
import type { WorkerOutboundMessage, WorkerRequestMap, WorkerRequestType } from '@/engine/protocol';
import type { EngineStatusChangedEvent } from '@/shared/messaging/events';
import type { ProtocolError } from '@/shared/messaging/errors';
import { createProtocolError } from '@/shared/messaging/errors';
import type {
	EngineDisposePayload,
	EngineDisposeReason,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineStatus,
	EngineStatusResult,
} from '@/shared/messaging/messages';

export type EngineHost = {
	initialize: () => Promise<EngineInitializeResult>;
	dispose: (payload: EngineDisposePayload) => Promise<EngineDisposeResult>;
	getStatus: () => EngineStatusResult;
	onStatusChanged: (listener: (event: EngineStatusChangedEvent) => void) => () => void;
	destroy: () => Promise<void>;
};

export type EngineHostTimeouts = {
	init: number;
	dispose: number;
};

export const ENGINE_HOST_WORKER_TIMEOUTS_MS: EngineHostTimeouts = {
	init: 45_000,
	dispose: 8_000,
};

export type EngineHostOptions = {
	workerFactory: () => Worker;
	timeouts?: Partial<EngineHostTimeouts>;
};

type PendingWorkerRequest = {
	requestType: WorkerRequestType;
	resolve: (data: unknown) => void;
	reject: (error: ProtocolError) => void;
};

type ActiveWorker = {
	worker: Worker;
	pending: Map<string, PendingWorkerRequest>;
};

export function createEngineHost(options: EngineHostOptions): EngineHost {
	const timeouts = { ...ENGINE_HOST_WORKER_TIMEOUTS_MS, ...options.timeouts };

	let state: EngineStatus = 'uninitialized';
	let destroyed = false;
	let activeWorker: ActiveWorker | null = null;
	let queueTail: Promise<void> = Promise.resolve();
	let joinableInitialize: Promise<EngineInitializeResult> | null = null;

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
		return { status: state, loadedModelIds: [] };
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
			return { initialized: true, loadedModelIds: [] };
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

		const active: ActiveWorker = { worker, pending: new Map() };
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
				setStatus('uninitialized');
			}
			return { disposed: true };
		}

		terminateWorker(active);
		if (activeWorker === active) {
			activeWorker = null;
		}
		if (!destroyed) {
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
		if (!pending || pending.requestType !== data.requestType) {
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

			// A failed worker must never be reported as usable again, regardless of
			// which operations were pending. A dispose in flight resolves its own
			// forced termination as uninitialized afterwards.
			setStatus('error');
		}
	}

	function sendWorkerRequest<T extends WorkerRequestType>(
		active: ActiveWorker,
		type: T,
		payload: WorkerRequestMap[T]['payload'],
		timeoutMs: number,
		deliveryFailureCode: WorkerErrorCode,
	): Promise<WorkerRequestMap[T]['result']> {
		return new Promise((resolve, reject) => {
			const requestId = crypto.randomUUID();
			const timeoutId = setTimeout(() => {
				active.pending.delete(requestId);
				reject(
					createProtocolError(
						'REQUEST_TIMEOUT',
						`The engine worker did not answer the ${type} request within ${timeoutMs} ms.`,
					),
				);
			}, timeoutMs);

			active.pending.set(requestId, {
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
				active.worker.postMessage({ type, requestId, payload });
			} catch (error) {
				active.pending.delete(requestId);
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
		const event: EngineStatusChangedEvent = { status: state, loadedModelIds: [] };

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
