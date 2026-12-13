import { afterEach, describe, expect, it, vi } from 'vitest';

import { createEngineHostPool } from './engine-host-pool';
import type { EngineHost } from './engine-host';
import type {
	EngineInitializeResult,
	EngineLoadModelPayload,
	EngineStatus,
	EngineStatusChangedEvent,
} from '@/shared/messaging/messages';
import type { WorkerTranslatePayload, WorkerTranslateResult } from '@/engine/protocol';

type FakeOptions = {
	initialize?: () => Promise<EngineInitializeResult>;
	loadModel?: (payload: EngineLoadModelPayload) => Promise<{ modelId: string; reused: boolean }>;
	translate?: (payload: WorkerTranslatePayload) => Promise<WorkerTranslateResult>;
};

type FakeInstance = {
	host: EngineHost;
	status: EngineStatus;
	loadedModelIds: string[];
	initializeCount: number;
	disposeCount: number;
	destroyCount: number;
	translatePayloads: WorkerTranslatePayload[];
	cancelTargets: string[];
	unloadedModelIds: string[];
	loadError: Error | null;
	emit: (status: EngineStatus, loadedModelIds?: string[]) => void;
};

function createFakeInstance(options: FakeOptions = {}): FakeInstance {
	const listeners = new Set<(event: EngineStatusChangedEvent) => void>();

	const instance: FakeInstance = {
		status: 'uninitialized',
		loadedModelIds: [],
		initializeCount: 0,
		disposeCount: 0,
		destroyCount: 0,
		translatePayloads: [],
		cancelTargets: [],
		unloadedModelIds: [],
		loadError: null,
		emit: (status, loadedModelIds) => {
			instance.status = status;

			if (loadedModelIds) {
				instance.loadedModelIds = [...loadedModelIds];
			}

			for (const listener of [...listeners]) {
				listener({ status, loadedModelIds: [...instance.loadedModelIds] });
			}
		},
		host: null as unknown as EngineHost,
	};

	const notify = () => {
		instance.emit(instance.status);
	};

	instance.host = {
		initialize: async () => {
			instance.initializeCount += 1;

			if (options.initialize) {
				const result = await options.initialize();
				notify();

				return result;
			}

			instance.emit('ready');

			return { initialized: true, loadedModelIds: [...instance.loadedModelIds] };
		},
		dispose: async () => {
			instance.disposeCount += 1;
			instance.emit('uninitialized', []);

			return { disposed: true };
		},
		loadModel: async (payload) => {
			if (instance.loadError) {
				throw instance.loadError;
			}

			if (options.loadModel) {
				const result = await options.loadModel(payload);
				notify();

				return result;
			}

			if (!instance.loadedModelIds.includes(payload.modelId)) {
				instance.loadedModelIds.push(payload.modelId);
			}

			notify();

			return { modelId: payload.modelId, reused: false };
		},
		unloadModel: async (payload) => {
			const had = instance.loadedModelIds.includes(payload.modelId);

			instance.unloadedModelIds.push(payload.modelId);
			instance.loadedModelIds = instance.loadedModelIds.filter(
				(modelId) => modelId !== payload.modelId,
			);
			notify();

			return { unloaded: had };
		},
		translate: async (payload) => {
			instance.translatePayloads.push(payload);

			if (options.translate) {
				return await options.translate(payload);
			}

			return translateResult(payload);
		},
		cancelTranslation: async (payload) => {
			instance.cancelTargets.push(payload.targetRequestId);

			return { cancelled: instance.translatePayloads.length > 0 };
		},
		getStatus: () => ({ status: instance.status, loadedModelIds: [...instance.loadedModelIds] }),
		onStatusChanged: (listener) => {
			listeners.add(listener);

			return () => {
				listeners.delete(listener);
			};
		},
		destroy: async () => {
			instance.destroyCount += 1;
			instance.emit('uninitialized', []);
		},
	};

	return instance;
}

type Hold = {
	hook: (payload: WorkerTranslatePayload) => Promise<WorkerTranslateResult>;
	running: () => number;
	release: () => void;
};

function createHold(): Hold {
	const pending: Array<{
		payload: WorkerTranslatePayload;
		resolve: (result: WorkerTranslateResult) => void;
	}> = [];

	return {
		hook: (payload) =>
			new Promise<WorkerTranslateResult>((resolve) => {
				pending.push({ payload, resolve });
			}),
		running: () => pending.length,
		release: () => {
			const batch = pending.splice(0, pending.length);

			for (const item of batch) {
				item.resolve(translateResult(item.payload));
			}
		},
	};
}

function createInstances(options: FakeOptions[] = []) {
	const instances: FakeInstance[] = [];
	let index = 0;

	return {
		next(): EngineHost {
			const option = index < options.length ? options[index] : options[options.length - 1];
			const instance = createFakeInstance(option);

			index += 1;
			instances.push(instance);

			return instance.host;
		},
		all: () => instances,
		count: () => instances.length,
	};
}

function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitFor(condition: () => boolean, message: string): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		if (condition()) {
			return;
		}

		await settle();
	}

	throw new Error(`Timed out while waiting for: ${message}`);
}

async function waitForWithFakeTimers(condition: () => boolean, message: string): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		if (condition()) {
			return;
		}

		await vi.advanceTimersByTimeAsync(0);
	}

	throw new Error(`Timed out while waiting for: ${message}`);
}

function translateResult(payload: WorkerTranslatePayload): WorkerTranslateResult {
	return {
		segments: payload.segments.map((text, index) => ({ index, text, sentences: [] })),
	};
}

function translation(modelId: string, segment: string): WorkerTranslatePayload {
	return { modelIds: [modelId], segments: [segment] };
}

function loadPayload(modelId: string, sourceLanguage: string, targetLanguage: string) {
	return { modelId, revision: `rev-${modelId}`, sourceLanguage, targetLanguage };
}

afterEach(() => {
	vi.useRealTimers();
});

describe('createEngineHostPool', () => {
	it('initializes a single instance and reports it as ready', async () => {
		const instances = createInstances();
		const pool = createEngineHostPool({ createHost: () => instances.next() });

		const result = await pool.initialize();

		expect(instances.count()).toBe(1);
		expect(result).toEqual({ initialized: true, loadedModelIds: [] });
		expect(pool.getStatus()).toEqual({ status: 'ready', loadedModelIds: [] });
	});

	it('joins a concurrent initialization instead of creating a second instance', async () => {
		const instances = createInstances();
		const pool = createEngineHostPool({ createHost: () => instances.next() });

		await Promise.all([pool.initialize(), pool.initialize()]);

		expect(instances.count()).toBe(1);
		expect(instances.all()[0]!.initializeCount).toBe(1);
	});

	it('rejects a request before initialization', async () => {
		const instances = createInstances();
		const pool = createEngineHostPool({ createHost: () => instances.next() });

		await expect(pool.translate(translation('uk-en', 'a'))).rejects.toMatchObject({
			code: 'ENGINE_NOT_READY',
		});
		expect(instances.count()).toBe(0);
	});

	it('does not grow for a single in-flight request', async () => {
		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({ createHost: () => instances.next() });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const running = pool.translate(translation('uk-en', 'a'));
		await waitFor(() => hold.running() === 1, 'the request reached the instance');

		expect(instances.count()).toBe(1);

		hold.release();
		await expect(running).resolves.toEqual(translateResult(translation('uk-en', 'a')));
	});

	it('runs two concurrent requests on two instances', async () => {
		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const first = pool.translate(translation('uk-en', 'a'));
		const second = pool.translate(translation('uk-en', 'b'));

		await waitFor(() => hold.running() === 2, 'both requests reached the engine at the same time');

		expect(instances.count()).toBe(2);
		expect(instances.all()[0]!.translatePayloads).toHaveLength(1);
		expect(instances.all()[1]!.translatePayloads).toHaveLength(1);

		hold.release();

		await expect(Promise.all([first, second])).resolves.toEqual([
			translateResult(translation('uk-en', 'a')),
			translateResult(translation('uk-en', 'b')),
		]);
	});

	it('caps the instances and hands the extra request to a busy one', async () => {
		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const running = [
			pool.translate(translation('uk-en', 'a')),
			pool.translate(translation('uk-en', 'b')),
			pool.translate(translation('uk-en', 'c')),
		];

		await waitFor(() => hold.running() === 3, 'every request reached an instance');

		expect(instances.count()).toBe(2);
		expect(instances.all()[0]!.translatePayloads).toHaveLength(2);
		expect(instances.all()[1]!.translatePayloads).toHaveLength(1);

		hold.release();

		await expect(Promise.all(running)).resolves.toHaveLength(3);
	});

	it('loads the known models into an instance it adds', async () => {
		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));
		await pool.loadModel(loadPayload('en-es', 'en', 'es'));

		const first = pool.translate(translation('uk-en', 'a'));
		const second = pool.translate(translation('en-es', 'b'));

		await waitFor(() => hold.running() === 2, 'the second request found a free instance');

		const grown = instances.all()[1]!;

		expect(grown.loadedModelIds).toEqual(['uk-en', 'en-es']);
		expect(grown.translatePayloads).toEqual([translation('en-es', 'b')]);

		hold.release();

		await Promise.all([first, second]);
	});

	it('dispatches a request no instance can serve instead of growing', async () => {
		const instances = createInstances();
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const running = pool.translate(translation('en-es', 'a'));

		await expect(running).resolves.toEqual(translateResult(translation('uk-en', 'a')));

		expect(instances.count()).toBe(1);
		expect(instances.all()[0]!.translatePayloads).toEqual([translation('en-es', 'a')]);
	});

	it('keeps the reported model set while an added instance loads', async () => {
		const hold = createHold();
		let releaseLoad!: () => void;

		const instances = createInstances([
			{ translate: hold.hook },
			{
				translate: hold.hook,
				loadModel: () =>
					new Promise((resolve) => {
						releaseLoad = () => resolve({ modelId: 'uk-en', reused: false });
					}),
			},
		]);

		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const first = pool.translate(translation('uk-en', 'a'));
		const second = pool.translate(translation('uk-en', 'b'));

		await waitFor(() => instances.count() === 2, 'the pool added an instance');

		// The primary reports its models even though the added instance has none yet.
		expect(pool.getStatus().loadedModelIds).toEqual(['uk-en']);
		expect(instances.all()[1]!.translatePayloads).toHaveLength(0);

		releaseLoad();
		await waitFor(() => hold.running() === 2, 'the added instance took the waiting request');

		hold.release();
		await Promise.all([first, second]);
	});

	it('serves the request on the alive instance when an added one fails to initialize', async () => {
		const instances = createInstances([
			{},
			{ initialize: () => Promise.reject(new Error('no worker')) },
		]);
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const first = pool.translate(translation('uk-en', 'a'));
		const second = pool.translate(translation('uk-en', 'b'));

		await expect(Promise.all([first, second])).resolves.toHaveLength(2);

		expect(instances.all()[1]!.disposeCount).toBe(1);
		expect(pool.getStatus()).toEqual({ status: 'ready', loadedModelIds: ['uk-en'] });
	});

	it('propagates a model load failure reported by any instance', async () => {
		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const first = pool.translate(translation('uk-en', 'a'));
		const second = pool.translate(translation('uk-en', 'b'));

		await waitFor(() => hold.running() === 2, 'both instances took a request');

		hold.release();
		await Promise.all([first, second]);

		expect(instances.count()).toBe(2);

		instances.all()[1]!.loadError = new Error('disk full');

		await expect(pool.loadModel(loadPayload('en-es', 'en', 'es'))).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			message: 'disk full',
		});
	});

	it('unloads from every live instance', async () => {
		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const first = pool.translate(translation('uk-en', 'a'));
		const second = pool.translate(translation('uk-en', 'b'));

		await waitFor(() => hold.running() === 2, 'both instances took a request');

		hold.release();
		await Promise.all([first, second]);

		await pool.unloadModel({ modelId: 'uk-en' });

		expect(instances.all().map((instance) => instance.unloadedModelIds)).toEqual([
			['uk-en'],
			['uk-en'],
		]);
		expect(instances.all()[1]!.loadedModelIds).toEqual([]);
		expect(pool.getStatus().loadedModelIds).toEqual([]);
	});

	it('cancels on every live instance', async () => {
		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const first = pool.translate(translation('uk-en', 'a'), { requestId: 'request-a' });
		const second = pool.translate(translation('uk-en', 'b'), { requestId: 'request-b' });

		await waitFor(() => hold.running() === 2, 'both instances took a request');

		await expect(pool.cancelTranslation({ targetRequestId: 'request-a' })).resolves.toEqual({
			cancelled: true,
		});

		expect(instances.all().map((instance) => instance.cancelTargets)).toEqual([
			['request-a'],
			['request-a'],
		]);

		hold.release();
		await Promise.all([first, second]);
	});

	it('reports the pool as failed when an instance reports an error', async () => {
		const instances = createInstances();
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		const events: EngineStatusChangedEvent[] = [];
		pool.onStatusChanged((event) => events.push(event));

		instances.all()[0]!.emit('error');

		expect(pool.getStatus().status).toBe('error');
		expect(events).toEqual([{ status: 'error', loadedModelIds: ['uk-en'] }]);
	});

	it('releases an idle extra instance and grows again without the unloaded model', async () => {
		vi.useFakeTimers();

		const hold = createHold();
		const instances = createInstances([{ translate: hold.hook }]);
		const pool = createEngineHostPool({
			createHost: () => instances.next(),
			maxSize: 2,
			idleReleaseMs: 1_000,
		});

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));
		await pool.loadModel(loadPayload('en-es', 'en', 'es'));

		const first = pool.translate(translation('en-es', 'a'));
		const second = pool.translate(translation('en-es', 'b'));

		await waitForWithFakeTimers(() => hold.running() === 2, 'both instances took a request');

		hold.release();
		await Promise.all([first, second]);

		expect(instances.count()).toBe(2);

		await vi.advanceTimersByTimeAsync(1_000);

		expect(instances.all()[1]!.disposeCount).toBe(1);
		expect(pool.getStatus()).toEqual({ status: 'ready', loadedModelIds: ['uk-en', 'en-es'] });

		await pool.unloadModel({ modelId: 'uk-en' });

		const third = pool.translate(translation('en-es', 'c'));
		const fourth = pool.translate(translation('en-es', 'd'));

		await waitForWithFakeTimers(() => instances.count() === 3, 'the pool added an instance again');

		expect(instances.all()[2]!.loadedModelIds).toEqual(['en-es']);
		expect(instances.all()[0]!.disposeCount).toBe(0);

		await waitForWithFakeTimers(() => hold.running() === 2, 'both instances took the new requests');

		hold.release();
		await Promise.all([third, fourth]);

		await vi.advanceTimersByTimeAsync(1_000);
	});

	it('disposes every instance and refuses further model operations', async () => {
		const instances = createInstances();
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.loadModel(loadPayload('uk-en', 'uk', 'en'));

		await pool.dispose({ reason: 'shutdown' });

		expect(instances.all()[0]!.disposeCount).toBe(1);
		expect(pool.getStatus()).toEqual({ status: 'uninitialized', loadedModelIds: [] });

		await expect(pool.loadModel(loadPayload('uk-en', 'uk', 'en'))).rejects.toMatchObject({
			code: 'ENGINE_NOT_READY',
		});

		await expect(pool.dispose({ reason: 'shutdown' })).resolves.toEqual({ disposed: true });
	});

	it('terminates instances on destroy and rejects later use', async () => {
		const instances = createInstances();
		const pool = createEngineHostPool({ createHost: () => instances.next(), maxSize: 2 });

		await pool.initialize();
		await pool.destroy();
		await pool.destroy();

		expect(instances.all()[0]!.disposeCount).toBe(1);
		await expect(pool.initialize()).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
		await expect(pool.translate(translation('uk-en', 'a'))).rejects.toMatchObject({
			code: 'ENGINE_DISPOSED',
		});
	});
});
