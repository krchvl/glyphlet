import { describe, expect, it, vi } from 'vitest';
import { createEngineHost } from './engine-host';
import type { WorkerOutboundMessage } from '@/engine/protocol';
import type { ModelFileRole } from '@/shared/engine-contracts';
import { createProtocolError } from '@/shared/messaging/protocol';

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type FakeWorkerMessage = {
	type: string;
	requestId: string;
	payload: unknown;
};

class FakeWorker {
	onmessage: ((event: MessageEvent<WorkerOutboundMessage>) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	onmessageerror: ((event: MessageEvent) => void) | null = null;
	terminated = false;
	sentMessages: FakeWorkerMessage[] = [];
	sentTransfers: Transferable[][] = [];
	failingRequestTypes = new Set<string>();

	postMessage(message: unknown, transfer?: Transferable[]): void {
		const request = message as FakeWorkerMessage;

		if (this.failingRequestTypes.has(request.type)) {
			throw new Error('postMessage rejected');
		}

		this.sentMessages.push(request);
		this.sentTransfers.push(transfer ?? []);
	}

	terminate(): void {
		this.terminated = true;
	}

	addEventListener(): void {}
	removeEventListener(): void {}
	dispatchEvent(): boolean {
		return true;
	}

	emitResponse(requestType: string, requestId: string, result: unknown): void {
		this.onmessage?.({
			data: { type: 'response', requestId, requestType, result },
		} as MessageEvent<WorkerOutboundMessage>);
	}

	emitEvent(event: string, payload: unknown): void {
		this.onmessage?.({
			data: { type: 'event', event, payload },
		} as MessageEvent<WorkerOutboundMessage>);
	}

	emitCrash(message = 'worker crashed'): void {
		this.onerror?.({ message } as ErrorEvent);
	}

	emitMessageError(): void {
		this.onmessageerror?.({} as MessageEvent);
	}

	lastRequestIdOfType(type: string): string | null {
		for (let index = this.sentMessages.length - 1; index >= 0; index -= 1) {
			const message = this.sentMessages[index]!;

			if (message.type === type) {
				return message.requestId;
			}
		}

		return null;
	}
}

function createHostHarness(
	options: {
		initTimeoutMs?: number;
		disposeTimeoutMs?: number;
		loadModelTimeoutMs?: number;
		unloadModelTimeoutMs?: number;
		workerSetup?: (worker: FakeWorker) => void;
		readModelFiles?: (ref: {
			modelId: string;
			revision: string;
		}) => Promise<Array<{ role: ModelFileRole; data: ArrayBuffer }>>;
	} = {},
) {
	const workers: FakeWorker[] = [];
	const readModelFiles = vi.fn(
		options.readModelFiles ??
			(async () => [
				{ role: 'model' as ModelFileRole, data: new ArrayBuffer(8) },
				{ role: 'lex' as ModelFileRole, data: new ArrayBuffer(4) },
				{ role: 'vocab' as ModelFileRole, data: new ArrayBuffer(2) },
			]),
	);
	const host = createEngineHost({
		// The fake implements the Worker surface the engine host actually uses.
		workerFactory: () => {
			const worker = new FakeWorker();
			options.workerSetup?.(worker);
			workers.push(worker);
			return worker as unknown as Worker;
		},
		readModelFiles,
		timeouts: {
			init: options.initTimeoutMs ?? 45_000,
			dispose: options.disposeTimeoutMs ?? 8_000,
			loadModel: options.loadModelTimeoutMs ?? 90_000,
			unloadModel: options.unloadModelTimeoutMs ?? 15_000,
		},
	});

	return { host, workers, readModelFiles };
}

function succeedInit(worker: FakeWorker): void {
	const requestId = worker.lastRequestIdOfType('init');
	if (!requestId) {
		throw new Error('The init request was not sent.');
	}

	worker.emitResponse('init', requestId, { success: true, data: { status: 'ready' } });
}

function failInit(worker: FakeWorker, code: string, message: string): void {
	const requestId = worker.lastRequestIdOfType('init');
	if (!requestId) {
		throw new Error('The init request was not sent.');
	}

	worker.emitResponse('init', requestId, {
		success: false,
		error: { code, message, retryable: false },
	});
}

function succeedDispose(worker: FakeWorker): void {
	const requestId = worker.lastRequestIdOfType('dispose');
	if (!requestId) {
		throw new Error('The dispose request was not sent.');
	}

	worker.emitResponse('dispose', requestId, { success: true, data: { disposed: true } });
}

function sentTypes(worker: FakeWorker): string[] {
	return worker.sentMessages.map((message) => message.type);
}

describe('createEngineHost', () => {
	describe('initialize', () => {
		it('creates a worker, sends init and reports ready', async () => {
			const { host, workers } = createHostHarness();
			const events: string[] = [];
			host.onStatusChanged((event) => events.push(event.status));

			const initializePromise = host.initialize();
			await flushAsync();

			expect(workers).toHaveLength(1);
			expect(sentTypes(workers[0]!)).toEqual(['init']);
			expect(host.getStatus().status).toBe('initializing');

			succeedInit(workers[0]!);
			await expect(initializePromise).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});

			expect(host.getStatus()).toEqual({ status: 'ready', loadedModelIds: [] });
			expect(events).toEqual(['initializing', 'ready']);
		});

		it('joins concurrent initialize calls into one worker and one init request', async () => {
			const { host, workers } = createHostHarness();

			const first = host.initialize();
			const second = host.initialize();
			await flushAsync();

			expect(second).toBe(first);
			expect(workers).toHaveLength(1);
			expect(sentTypes(workers[0]!)).toEqual(['init']);

			succeedInit(workers[0]!);
			await expect(first).resolves.toEqual({ initialized: true, loadedModelIds: [] });
			await expect(second).resolves.toEqual({ initialized: true, loadedModelIds: [] });
		});

		it('initializes again without a worker when already ready', async () => {
			const { host, workers } = createHostHarness();

			const first = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await first;

			const second = host.initialize();
			await expect(second).resolves.toEqual({ initialized: true, loadedModelIds: [] });

			expect(workers).toHaveLength(1);
			expect(host.getStatus().status).toBe('ready');
		});

		it('does not join an initialize submitted after a dispose barrier', async () => {
			const { host, workers } = createHostHarness();

			const first = host.initialize();
			const disposePromise = host.dispose({ reason: 'reconfiguration' });
			const second = host.initialize();

			expect(second).not.toBe(first);
			await flushAsync();
			expect(workers).toHaveLength(1);

			succeedInit(workers[0]!);
			await first;
			await flushAsync();

			expect(sentTypes(workers[0]!)).toEqual(['init', 'dispose']);

			succeedDispose(workers[0]!);
			await expect(disposePromise).resolves.toEqual({ disposed: true });
			await flushAsync();

			expect(workers).toHaveLength(2);
			succeedInit(workers[1]!);
			await expect(second).resolves.toEqual({ initialized: true, loadedModelIds: [] });
			expect(host.getStatus().status).toBe('ready');
		});

		it('rejects with ENGINE_INITIALIZATION_FAILED when the worker factory throws', async () => {
			const host = createEngineHost({
				workerFactory: () => {
					throw new Error('no worker available');
				},
			});

			await expect(host.initialize()).rejects.toMatchObject({
				code: 'ENGINE_INITIALIZATION_FAILED',
			});
			expect(host.getStatus().status).toBe('error');
		});

		it('rejects with ENGINE_INITIALIZATION_FAILED when postMessage throws during init', async () => {
			const { host, workers } = createHostHarness({
				workerSetup: (worker) => worker.failingRequestTypes.add('init'),
			});

			const initializePromise = host.initialize();
			await flushAsync();

			await expect(initializePromise).rejects.toMatchObject({
				code: 'ENGINE_INITIALIZATION_FAILED',
			});
			expect(host.getStatus().status).toBe('error');
			expect(workers[0]!.terminated).toBe(true);
		});

		it('preserves the worker-reported error code from a failed init response', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();

			failInit(workers[0]!, 'UNSUPPORTED_RUNTIME', 'SIMD is not available.');
			await expect(initializePromise).rejects.toMatchObject({
				code: 'UNSUPPORTED_RUNTIME',
			});
			expect(host.getStatus().status).toBe('error');
		});

		it('reports a snapshot state while an initialize is queued', async () => {
			const { host, workers } = createHostHarness();

			expect(host.getStatus().status).toBe('uninitialized');

			const first = host.initialize();
			const second = host.initialize();
			await flushAsync();

			expect(host.getStatus().status).toBe('initializing');
			expect(workers).toHaveLength(1);

			succeedInit(workers[0]!);
			await first;
			await second;

			expect(host.getStatus().status).toBe('ready');
		});
	});

	describe('dispose', () => {
		it('performs a graceful dispose and returns to uninitialized', async () => {
			const { host, workers } = createHostHarness();
			const events: string[] = [];
			host.onStatusChanged((event) => events.push(event.status));

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			const disposePromise = host.dispose({ reason: 'idle' });
			await flushAsync();

			expect(sentTypes(workers[0]!)).toEqual(['init', 'dispose']);
			expect(host.getStatus().status).toBe('disposing');

			succeedDispose(workers[0]!);
			await expect(disposePromise).resolves.toEqual({ disposed: true });

			expect(workers[0]!.terminated).toBe(true);
			expect(host.getStatus()).toEqual({ status: 'uninitialized', loadedModelIds: [] });
			expect(events).toEqual(['initializing', 'ready', 'disposing', 'uninitialized']);
		});

		it('returns disposed:true without creating a worker when uninitialized', async () => {
			const { host, workers } = createHostHarness();

			await expect(host.dispose({})).resolves.toEqual({ disposed: true });
			expect(workers).toHaveLength(0);
		});

		it('resolves repeated dispose without a second teardown', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			const firstDispose = host.dispose({ reason: 'idle' });
			await flushAsync();
			succeedDispose(workers[0]!);
			await firstDispose;

			await expect(host.dispose({ reason: 'idle' })).resolves.toEqual({ disposed: true });
			expect(sentTypes(workers[0]!)).toEqual(['init', 'dispose']);
		});

		it('forces termination and returns uninitialized when the worker fails during dispose', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			const disposePromise = host.dispose({ reason: 'idle' });
			await flushAsync();

			workers[0]!.emitCrash('crash during dispose');
			await expect(disposePromise).resolves.toEqual({ disposed: true });

			expect(workers[0]!.terminated).toBe(true);
			expect(host.getStatus().status).toBe('uninitialized');
		});

		it('forces termination when the dispose response reports a failure', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			const disposePromise = host.dispose({ reason: 'idle' });
			await flushAsync();

			const requestId = workers[0]!.lastRequestIdOfType('dispose');
			workers[0]!.emitResponse('dispose', requestId!, {
				success: false,
				error: { code: 'INTERNAL_ERROR', message: 'teardown failed', retryable: false },
			});

			await expect(disposePromise).resolves.toEqual({ disposed: true });
			expect(workers[0]!.terminated).toBe(true);
			expect(host.getStatus().status).toBe('uninitialized');
		});

		it('forces termination when postMessage throws during dispose', async () => {
			const { host, workers } = createHostHarness({
				workerSetup: (worker) => worker.failingRequestTypes.add('dispose'),
			});

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			await expect(host.dispose({ reason: 'idle' })).resolves.toEqual({ disposed: true });

			expect(workers[0]!.terminated).toBe(true);
			expect(host.getStatus().status).toBe('uninitialized');
		});

		it('serializes dispose behind a pending initialize', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();

			const disposePromise = host.dispose({ reason: 'idle' });
			await flushAsync();

			expect(sentTypes(workers[0]!)).toEqual(['init']);

			succeedInit(workers[0]!);
			await initializePromise;
			await flushAsync();

			expect(sentTypes(workers[0]!)).toEqual(['init', 'dispose']);

			succeedDispose(workers[0]!);
			await expect(disposePromise).resolves.toEqual({ disposed: true });
		});
	});

	describe('worker failures', () => {
		it('rejects pending requests and enters error state when the worker crashes during init', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();

			workers[0]!.emitCrash('crash during init');
			await expect(initializePromise).rejects.toMatchObject({
				code: 'INTERNAL_ERROR',
			});

			expect(workers[0]!.terminated).toBe(true);
			expect(host.getStatus().status).toBe('error');
		});

		it('treats messageerror like a worker failure during init', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();

			workers[0]!.emitMessageError();
			await expect(initializePromise).rejects.toMatchObject({
				code: 'INTERNAL_ERROR',
			});
			expect(host.getStatus().status).toBe('error');
		});

		it('treats a fatal stateChanged event like a worker failure during init', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();

			workers[0]!.emitEvent('stateChanged', {
				state: 'error',
				error: { code: 'UNSUPPORTED_RUNTIME', message: 'abort', retryable: false },
			});

			await expect(initializePromise).rejects.toMatchObject({
				code: 'UNSUPPORTED_RUNTIME',
			});
			expect(host.getStatus().status).toBe('error');
		});

		it('enters error state when a ready worker fails with no pending requests', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			workers[0]!.emitCrash('idle crash');

			expect(workers[0]!.terminated).toBe(true);
			expect(host.getStatus().status).toBe('error');
		});

		it('enters error state when a ready worker fails while a request is pending', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			const disposePromise = host.dispose({ reason: 'idle' });
			await flushAsync();

			workers[0]!.emitCrash('crash with a pending request');

			expect(workers[0]!.terminated).toBe(true);
			expect(host.getStatus().status).toBe('error');

			await expect(disposePromise).resolves.toEqual({ disposed: true });
			expect(host.getStatus().status).toBe('uninitialized');

			const second = host.initialize();
			await flushAsync();

			expect(workers).toHaveLength(2);
			succeedInit(workers[1]!);
			await expect(second).resolves.toEqual({ initialized: true, loadedModelIds: [] });
		});

		it('creates a fresh worker when initializing after an error', async () => {
			const { host, workers } = createHostHarness();

			const first = host.initialize();
			await flushAsync();
			workers[0]!.emitCrash('first run failed');
			await expect(first).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });

			const second = host.initialize();
			await flushAsync();

			expect(workers).toHaveLength(2);
			expect(workers[0]!.terminated).toBe(true);
			expect(workers[1]!.terminated).toBe(false);

			succeedInit(workers[1]!);
			await expect(second).resolves.toEqual({ initialized: true, loadedModelIds: [] });
			expect(host.getStatus().status).toBe('ready');
		});

		it('ignores late events from a terminated worker after a new one is created', async () => {
			const { host, workers } = createHostHarness();

			const first = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await first;

			workers[0]!.emitCrash('idle crash');
			expect(host.getStatus().status).toBe('error');

			const second = host.initialize();
			await flushAsync();
			succeedInit(workers[1]!);
			await second;
			expect(host.getStatus().status).toBe('ready');

			workers[0]!.emitCrash('late crash from the old worker');
			workers[0]!.emitEvent('stateChanged', { state: 'error' });

			expect(host.getStatus().status).toBe('ready');
			expect(workers[1]!.terminated).toBe(false);
		});

		it('ignores malformed worker messages', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();

			workers[0]!.onmessage?.({ data: null } as unknown as MessageEvent<WorkerOutboundMessage>);
			workers[0]!.onmessage?.({
				data: { type: 'unknown' },
			} as unknown as MessageEvent<WorkerOutboundMessage>);
			workers[0]!.onmessage?.({
				data: { type: 'response', requestId: 'missing', requestType: 'init', result: null },
			} as unknown as MessageEvent<WorkerOutboundMessage>);

			succeedInit(workers[0]!);
			await expect(initializePromise).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});
		});
		it('ignores malformed and mismatched worker responses', async () => {
			const { host, workers } = createHostHarness();

			const initializePromise = host.initialize();
			await flushAsync();

			const requestId = workers[0]!.lastRequestIdOfType('init')!;

			// A success result without data, a response without an error object, and a
			// response of another request type must not settle the pending request.
			workers[0]!.emitResponse('init', requestId, { success: true });
			workers[0]!.emitResponse('init', requestId, {
				success: false,
				error: { wrong: 'shape' },
			});
			workers[0]!.emitResponse('dispose', requestId, {
				success: true,
				data: { disposed: true },
			});

			succeedInit(workers[0]!);
			await expect(initializePromise).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});
			expect(host.getStatus().status).toBe('ready');
		});
	});

	describe('status listeners', () => {
		it('stops delivering events after unsubscribe', async () => {
			const { host, workers } = createHostHarness();
			const events: string[] = [];
			const unsubscribe = host.onStatusChanged((event) => events.push(event.status));

			unsubscribe();

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			expect(events).toEqual([]);
		});

		it('isolates listener exceptions', async () => {
			const { host, workers } = createHostHarness();
			const events: string[] = [];
			host.onStatusChanged(() => {
				throw new Error('listener failed');
			});
			host.onStatusChanged((event) => events.push(event.status));

			const initializePromise = host.initialize();
			await flushAsync();
			succeedInit(workers[0]!);
			await initializePromise;

			expect(events).toEqual(['initializing', 'ready']);
		});
	});

	describe('destroy', () => {
		it('rejects reuse with ENGINE_DISPOSED', async () => {
			const { host } = createHostHarness();

			await host.destroy();

			await expect(host.initialize()).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			await expect(host.dispose({})).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			await expect(host.destroy()).resolves.toBeUndefined();
		});

		it('terminates the worker, clears listeners and resets the reported state', async () => {
			const { host, workers } = createHostHarness();
			const events: string[] = [];
			host.onStatusChanged((event) => events.push(event.status));

			const initializePromise = host.initialize();
			await flushAsync();

			await host.destroy();

			await expect(initializePromise).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			expect(workers[0]!.terminated).toBe(true);
			expect(events).toEqual(['initializing']);
			expect(host.getStatus().status).toBe('uninitialized');
		});
	});

	describe('worker command timeouts', () => {
		it('fails initialization after the init deadline', async () => {
			vi.useFakeTimers();
			try {
				const { host, workers } = createHostHarness({ initTimeoutMs: 1_000 });

				const initializePromise = host.initialize();
				const rejection = expect(initializePromise).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});
				await vi.advanceTimersByTimeAsync(0);
				expect(sentTypes(workers[0]!)).toEqual(['init']);

				await vi.advanceTimersByTimeAsync(1_000);
				await rejection;

				expect(workers[0]!.terminated).toBe(true);
				expect(host.getStatus().status).toBe('error');
			} finally {
				vi.useRealTimers();
			}
		});

		it('starts the dispose deadline only after the operation leaves the queue', async () => {
			vi.useFakeTimers();
			try {
				const { host, workers } = createHostHarness({
					initTimeoutMs: 60_000,
					disposeTimeoutMs: 1_000,
				});

				const initializePromise = host.initialize();
				await vi.advanceTimersByTimeAsync(0);

				const disposePromise = host.dispose({ reason: 'idle' });

				await vi.advanceTimersByTimeAsync(2_000);
				expect(sentTypes(workers[0]!)).toEqual(['init']);

				succeedInit(workers[0]!);
				await initializePromise;
				await vi.advanceTimersByTimeAsync(0);
				expect(sentTypes(workers[0]!)).toEqual(['init', 'dispose']);

				await vi.advanceTimersByTimeAsync(1_000);
				await expect(disposePromise).resolves.toEqual({ disposed: true });

				expect(workers[0]!.terminated).toBe(true);
				expect(host.getStatus().status).toBe('uninitialized');
			} finally {
				vi.useRealTimers();
			}
		});
	});

	describe('createEngineHost model operations', () => {
		const LOAD_REF = {
			modelId: 'en-es',
			revision: 'rev-1',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		};

		function succeedWorkerRequest(worker: FakeWorker, type: string, data: unknown): void {
			const requestId = worker.lastRequestIdOfType(type);

			if (!requestId) {
				throw new Error(`The ${type} request was not sent.`);
			}

			worker.emitResponse(type, requestId, { success: true, data });
		}

		function failWorkerRequest(worker: FakeWorker, type: string, code: string): void {
			const requestId = worker.lastRequestIdOfType(type);

			if (!requestId) {
				throw new Error(`The ${type} request was not sent.`);
			}

			worker.emitResponse(type, requestId, {
				success: false,
				error: { code, message: `${type} failed.`, retryable: false },
			});
		}

		async function createReadyHost(
			options: Parameters<typeof createHostHarness>[0] = {},
		): Promise<ReturnType<typeof createHostHarness>> {
			const harness = createHostHarness(options);
			const initializePromise = harness.host.initialize();

			await flushAsync();
			succeedInit(harness.workers[0]!);
			await initializePromise;

			return harness;
		}

		it('loads a model with aligned files, transfers the bytes and reports it as loaded', async () => {
			const { host, workers } = await createReadyHost();

			const loadPromise = host.loadModel(LOAD_REF);
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();

			const request = workers[0]!.sentMessages.find((message) => message.type === 'loadModel')!;
			const files = (request.payload as { files: Array<{ role: string; alignment: number }> })
				.files;

			expect(files.map((file) => file.role)).toEqual(['model', 'lex', 'vocab']);
			expect(files.map((file) => file.alignment)).toEqual([256, 64, 64]);
			expect(workers[0]!.sentTransfers.at(-1)).toHaveLength(3);

			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });

			await expect(loadPromise).resolves.toEqual({ modelId: 'en-es', reused: false });
			expect(host.getStatus().loadedModelIds).toEqual(['en-es']);
		});

		it('reuses a loaded model without reading files or touching the worker', async () => {
			const { host, workers, readModelFiles } = await createReadyHost();

			const first = host.loadModel(LOAD_REF);
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
			await first;

			await expect(host.loadModel(LOAD_REF)).resolves.toEqual({ modelId: 'en-es', reused: true });

			expect(readModelFiles).toHaveBeenCalledTimes(1);
			expect(sentTypes(workers[0]!)).toEqual(['init', 'unloadModel', 'loadModel']);
		});

		it('serializes concurrent loads of one model and reuses the completed load', async () => {
			let releaseFirstRead: (() => void) | null = null;
			const firstReadGate = new Promise<void>((resolve) => {
				releaseFirstRead = resolve;
			});
			let readCalls = 0;

			const { host, workers } = await createReadyHost({
				readModelFiles: async () => {
					readCalls += 1;

					if (readCalls === 1) {
						await firstReadGate;
					}

					return [
						{ role: 'model' as ModelFileRole, data: new ArrayBuffer(8) },
						{ role: 'lex' as ModelFileRole, data: new ArrayBuffer(4) },
						{ role: 'vocab' as ModelFileRole, data: new ArrayBuffer(2) },
					];
				},
			});

			const first = host.loadModel(LOAD_REF);
			await flushAsync();

			// The second concurrent load waits for the per-model lock instead of racing
			// the first with an unload.
			const second = host.loadModel(LOAD_REF);
			await flushAsync();
			expect(readCalls).toBe(1);

			releaseFirstRead!();
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });

			await expect(first).resolves.toEqual({ modelId: 'en-es', reused: false });

			// The re-check under the lock answers reused:true without reading the files
			// again and without touching the worker.
			await expect(second).resolves.toEqual({ modelId: 'en-es', reused: true });
			expect(readCalls).toBe(1);
			expect(sentTypes(workers[0]!)).toEqual(['init', 'unloadModel', 'loadModel']);
		});

		it('unloads the old revision and loads the new one on a revision bump', async () => {
			const { host, workers, readModelFiles } = await createReadyHost();

			const first = host.loadModel(LOAD_REF);
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
			await first;

			const second = host.loadModel({ ...LOAD_REF, revision: 'rev-2' });
			await flushAsync();

			// The new files are read and verified before the loaded revision is unloaded.
			expect(readModelFiles).toHaveBeenCalledTimes(2);
			expect(sentTypes(workers[0]!)).toEqual(['init', 'unloadModel', 'loadModel', 'unloadModel']);

			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: true });
			await flushAsync();

			expect(sentTypes(workers[0]!)).toEqual([
				'init',
				'unloadModel',
				'loadModel',
				'unloadModel',
				'loadModel',
			]);

			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });

			await expect(second).resolves.toEqual({ modelId: 'en-es', reused: false });
			expect(host.getStatus().loadedModelIds).toEqual(['en-es']);
		});

		it('leaves the model unloaded when loading the new revision fails', async () => {
			const { host, workers, readModelFiles } = await createReadyHost();

			const first = host.loadModel(LOAD_REF);
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
			await first;

			const second = host.loadModel({ ...LOAD_REF, revision: 'rev-2' });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: true });
			await flushAsync();
			failWorkerRequest(workers[0]!, 'loadModel', 'MODEL_LOAD_FAILED');

			await expect(second).rejects.toMatchObject({ code: 'MODEL_LOAD_FAILED' });
			expect(host.getStatus().loadedModelIds).toEqual([]);
			expect(readModelFiles).toHaveBeenCalledTimes(2);

			// The retry must not short-circuit into a phantom reuse of the old revision.
			const retry = host.loadModel({ ...LOAD_REF, revision: 'rev-2' });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
			await expect(retry).resolves.toEqual({ modelId: 'en-es', reused: false });
		});

		it('propagates a reader failure and keeps the model unloaded', async () => {
			const { host } = await createReadyHost({
				readModelFiles: async () => {
					throw createProtocolError(
						'MODEL_VERIFICATION_FAILED',
						'The installation failed verification.',
					);
				},
			});

			await expect(host.loadModel(LOAD_REF)).rejects.toMatchObject({
				code: 'MODEL_VERIFICATION_FAILED',
			});
			expect(host.getStatus().loadedModelIds).toEqual([]);
		});

		it('unloads through the worker and reports the worker answer for unknown models', async () => {
			const { host, workers } = await createReadyHost();

			// The host consults the worker even when its own tracking lacks the model:
			// the worker may hold it after a load whose response timed out.
			const unknownUnload = host.unloadModel({ modelId: 'en-es' });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });

			await expect(unknownUnload).resolves.toEqual({ unloaded: false });
			expect(sentTypes(workers[0]!)).toEqual(['init', 'unloadModel']);

			const load = host.loadModel(LOAD_REF);
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
			await load;

			const unload = host.unloadModel({ modelId: 'en-es' });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: true });

			await expect(unload).resolves.toEqual({ unloaded: true });
			expect(host.getStatus().loadedModelIds).toEqual([]);
		});

		it('reconciles the loaded-model tracking when a load response arrives after its timeout', async () => {
			vi.useFakeTimers();
			try {
				const { host, workers, readModelFiles } = createHostHarness({ loadModelTimeoutMs: 1_000 });

				const initializePromise = host.initialize();
				await vi.advanceTimersByTimeAsync(0);
				succeedInit(workers[0]!);
				await initializePromise;

				const load = host.loadModel(LOAD_REF);
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
				const rejection = expect(load).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
				await vi.advanceTimersByTimeAsync(0);
				await vi.advanceTimersByTimeAsync(1_000);
				await rejection;
				expect(host.getStatus().loadedModelIds).toEqual([]);
				expect(readModelFiles).toHaveBeenCalledTimes(1);

				// The worker finishes the load anyway; the late response reconciles the
				// host-side tracking instead of being dropped as unknown.
				succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
				await vi.advanceTimersByTimeAsync(0);
				expect(host.getStatus().loadedModelIds).toEqual(['en-es']);

				// A second late response for the same request must not double-register.
				succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
				await vi.advanceTimersByTimeAsync(0);
				expect(host.getStatus().loadedModelIds).toEqual(['en-es']);

				const unload = host.unloadModel({ modelId: 'en-es' });
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: true });
				await expect(unload).resolves.toEqual({ unloaded: true });

				const reload = host.loadModel({ ...LOAD_REF, revision: 'rev-2' });
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: true });
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });

				await expect(reload).resolves.toEqual({ modelId: 'en-es', reused: false });
				expect(host.getStatus().loadedModelIds).toEqual(['en-es']);
			} finally {
				vi.useRealTimers();
			}
		});

		it('reconciles the registry when a timed-out unload finishes late', async () => {
			vi.useFakeTimers();
			try {
				const { host, workers } = createHostHarness({ unloadModelTimeoutMs: 1_000 });

				const initializePromise = host.initialize();
				await vi.advanceTimersByTimeAsync(0);
				succeedInit(workers[0]!);
				await initializePromise;

				const load = host.loadModel(LOAD_REF);
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
				await load;

				expect(host.getStatus().loadedModelIds).toEqual(['en-es']);

				const unload = host.unloadModel({ modelId: 'en-es' });
				await vi.advanceTimersByTimeAsync(0);
				const rejection = expect(unload).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
				await vi.advanceTimersByTimeAsync(1_000);
				await rejection;

				// The registry still trusts the worker until the late response
				// arrives; the model stays observable as loaded in the meantime.
				expect(host.getStatus().loadedModelIds).toEqual(['en-es']);

				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: true });
				await vi.advanceTimersByTimeAsync(0);

				// The late worker-side success must not leave a stale loaded entry:
				// a same-revision reload would otherwise be answered with reused
				// and translate would fail with MODEL_NOT_FOUND.
				expect(host.getStatus().loadedModelIds).toEqual([]);

				const reload = host.loadModel(LOAD_REF);
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });

				await expect(reload).resolves.toEqual({ modelId: 'en-es', reused: false });
			} finally {
				vi.useRealTimers();
			}
		});

		it('unloads from the worker before a fresh load to heal a desynced registry', async () => {
			vi.useFakeTimers();
			try {
				const { host, workers } = createHostHarness({ loadModelTimeoutMs: 1_000 });

				const initializePromise = host.initialize();
				await vi.advanceTimersByTimeAsync(0);
				succeedInit(workers[0]!);
				await initializePromise;

				const first = host.loadModel(LOAD_REF);
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
				const rejection = expect(first).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
				await vi.advanceTimersByTimeAsync(0);
				await vi.advanceTimersByTimeAsync(1_000);
				await rejection;

				// The worker-side outcome is unknown: the retry unloads before loading so
				// a late worker-side success cannot block the fresh load.
				const retry = host.loadModel(LOAD_REF);
				await vi.advanceTimersByTimeAsync(0);
				expect(sentTypes(workers[0]!)).toEqual(['init', 'unloadModel', 'loadModel', 'unloadModel']);

				succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
				await vi.advanceTimersByTimeAsync(0);
				expect(sentTypes(workers[0]!)).toEqual([
					'init',
					'unloadModel',
					'loadModel',
					'unloadModel',
					'loadModel',
				]);

				succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });

				await expect(retry).resolves.toEqual({ modelId: 'en-es', reused: false });
				expect(host.getStatus().loadedModelIds).toEqual(['en-es']);
			} finally {
				vi.useRealTimers();
			}
		});

		it('sends translate with the caller requestId and resolves the result', async () => {
			const { host, workers } = await createReadyHost();

			const translate = host.translate(
				{ modelIds: ['en-es'], segments: ['Hello'] },
				{ requestId: 'req-1' },
			);
			await flushAsync();

			const request = workers[0]!.sentMessages.find((message) => message.type === 'translate')!;

			expect(request.requestId).toBe('req-1');
			expect(request.payload).toEqual({ modelIds: ['en-es'], segments: ['Hello'] });

			succeedWorkerRequest(workers[0]!, 'translate', {
				segments: [{ index: 0, text: 'Hola', sentences: [] }],
			});

			await expect(translate).resolves.toEqual({
				segments: [{ index: 0, text: 'Hola', sentences: [] }],
			});
		});

		it('sends cancelTranslation with its own requestId and the target in the payload', async () => {
			const { host, workers } = await createReadyHost();

			const cancel = host.cancelTranslation({ targetRequestId: 'req-1', reason: 'user' });
			await flushAsync();

			const request = workers[0]!.sentMessages.find((message) => message.type === 'cancel')!;

			expect(request.requestId).not.toBe('req-1');
			expect(request.payload).toEqual({ targetRequestId: 'req-1', reason: 'user' });

			succeedWorkerRequest(workers[0]!, 'cancel', { cancelled: true });

			await expect(cancel).resolves.toEqual({ cancelled: true });
		});

		it('answers cancelTranslation with cancelled:false when the engine is not ready', async () => {
			const { host } = createHostHarness();

			await expect(host.cancelTranslation({ targetRequestId: 'req-1' })).resolves.toEqual({
				cancelled: false,
			});
		});

		it('rejects model operations with ENGINE_NOT_READY before initialization', async () => {
			const { host } = createHostHarness();

			await expect(host.loadModel(LOAD_REF)).rejects.toMatchObject({ code: 'ENGINE_NOT_READY' });
			await expect(host.unloadModel({ modelId: 'en-es' })).rejects.toMatchObject({
				code: 'ENGINE_NOT_READY',
			});
			await expect(
				host.translate({ modelIds: ['en-es'], segments: ['Hello'] }),
			).rejects.toMatchObject({ code: 'ENGINE_NOT_READY' });
		});

		it('rejects model operations with ENGINE_DISPOSED after destroy', async () => {
			const { host } = await createReadyHost();

			await host.destroy();

			await expect(host.loadModel(LOAD_REF)).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			await expect(
				host.translate({ modelIds: ['en-es'], segments: ['Hello'] }),
			).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
		});

		it('enters the error state and drops loaded models when the worker crashes during a translate', async () => {
			const { host, workers } = await createReadyHost();

			const translate = host.translate(
				{ modelIds: ['en-es'], segments: ['Hello'] },
				{ requestId: 'req-1' },
			);
			await flushAsync();

			workers[0]!.emitCrash('crash with a pending translate');

			await expect(translate).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
			expect(host.getStatus().status).toBe('error');
			expect(host.getStatus().loadedModelIds).toEqual([]);

			const second = host.initialize();
			await flushAsync();

			expect(workers).toHaveLength(2);

			succeedInit(workers[1]!);
			await second;

			expect(host.getStatus().status).toBe('ready');
		});

		it('recovers with a fresh worker and re-reads the files when the worker crashes during a load', async () => {
			const { host, workers, readModelFiles } = await createReadyHost();

			const load = host.loadModel(LOAD_REF);
			await flushAsync();

			workers[0]!.emitCrash('crash with a pending load');

			await expect(load).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
			expect(host.getStatus().status).toBe('error');
			expect(host.getStatus().loadedModelIds).toEqual([]);

			const second = host.initialize();
			await flushAsync();
			succeedInit(workers[1]!);
			await second;

			const retry = host.loadModel(LOAD_REF);
			await flushAsync();

			expect(sentTypes(workers[1]!)).toEqual(['init', 'unloadModel']);
			expect(readModelFiles).toHaveBeenCalledTimes(2);

			succeedWorkerRequest(workers[1]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			expect(sentTypes(workers[1]!)).toEqual(['init', 'unloadModel', 'loadModel']);

			succeedWorkerRequest(workers[1]!, 'loadModel', { modelId: 'en-es', reused: false });
			await expect(retry).resolves.toEqual({ modelId: 'en-es', reused: false });
		});

		it('rejects loadModel with MODEL_LOAD_FAILED when postMessage fails', async () => {
			const { host, workers } = await createReadyHost({
				workerSetup: (worker) => {
					worker.failingRequestTypes.add('loadModel');
				},
			});

			const load = host.loadModel(LOAD_REF);
			await flushAsync();

			// The preceding self-healing unload must succeed for the load attempt to happen.
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });

			await expect(load).rejects.toMatchObject({ code: 'MODEL_LOAD_FAILED' });
			expect(host.getStatus().loadedModelIds).toEqual([]);
		});

		it('clears the loaded models on dispose and reports them after re-initialization', async () => {
			const { host, workers } = await createReadyHost();

			const load = host.loadModel(LOAD_REF);
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'unloadModel', { unloaded: false });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'loadModel', { modelId: 'en-es', reused: false });
			await load;

			const dispose = host.dispose({ reason: 'idle' });
			await flushAsync();
			succeedWorkerRequest(workers[0]!, 'dispose', { disposed: true });
			await dispose;

			expect(host.getStatus()).toEqual({ status: 'uninitialized', loadedModelIds: [] });

			const second = host.initialize();
			await flushAsync();

			expect(workers).toHaveLength(2);
			succeedInit(workers[1]!);

			await expect(second).resolves.toEqual({ initialized: true, loadedModelIds: [] });
		});

		it('fails a translate after the translate deadline and marks the runtime failed', async () => {
			vi.useFakeTimers();
			try {
				const { host, workers } = createHostHarness();

				const initializePromise = host.initialize();
				await vi.advanceTimersByTimeAsync(0);
				succeedInit(workers[0]!);
				await initializePromise;

				const translate = host.translate({ modelIds: ['en-es'], segments: ['Hello'] });
				const rejection = expect(translate).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });

				await vi.advanceTimersByTimeAsync(55_000);
				await rejection;

				// A translate that outlives its deadline blocks the worker's event
				// loop, so the runtime goes through the fatal failure path.
				expect(host.getStatus()).toEqual({ status: 'error', loadedModelIds: [] });
			} finally {
				vi.useRealTimers();
			}
		});

		it('recovers with a fresh worker after a translate deadline', async () => {
			vi.useFakeTimers();
			try {
				const { host, workers } = createHostHarness();

				const initializePromise = host.initialize();
				await vi.advanceTimersByTimeAsync(0);
				succeedInit(workers[0]!);
				await initializePromise;

				const hung = host.translate({ modelIds: ['en-es'], segments: ['Hello'] });
				const hungRejection = expect(hung).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
				await vi.advanceTimersByTimeAsync(55_000);
				await hungRejection;

				const reinitialize = host.initialize();
				await vi.advanceTimersByTimeAsync(0);
				succeedInit(workers[1]!);
				await reinitialize;

				expect(workers).toHaveLength(2);

				const retried = host.translate({ modelIds: ['en-es'], segments: ['Hello'] });
				await vi.advanceTimersByTimeAsync(0);
				succeedWorkerRequest(workers[1]!, 'translate', {
					segments: [{ index: 0, text: 'Hola', sentences: [] }],
				});

				await expect(retried).resolves.toEqual({
					segments: [{ index: 0, text: 'Hola', sentences: [] }],
				});
			} finally {
				vi.useRealTimers();
			}
		});
	});
});
