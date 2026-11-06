import { describe, expect, it, vi } from 'vitest';
import { createEngineHost } from './engine-host';
import type { WorkerOutboundMessage } from '@/engine/protocol';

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
	failingRequestTypes = new Set<string>();

	postMessage(message: unknown): void {
		const request = message as FakeWorkerMessage;

		if (this.failingRequestTypes.has(request.type)) {
			throw new Error('postMessage rejected');
		}

		this.sentMessages.push(request);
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
		workerSetup?: (worker: FakeWorker) => void;
	} = {},
) {
	const workers: FakeWorker[] = [];
	const host = createEngineHost({
		// The fake implements the Worker surface the engine host actually uses.
		workerFactory: () => {
			const worker = new FakeWorker();
			options.workerSetup?.(worker);
			workers.push(worker);
			return worker as unknown as Worker;
		},
		timeouts: {
			init: options.initTimeoutMs ?? 45_000,
			dispose: options.disposeTimeoutMs ?? 8_000,
		},
	});

	return { host, workers };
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
});
