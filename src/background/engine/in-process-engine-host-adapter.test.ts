import { describe, expect, it } from 'vitest';
import { createInProcessEngineHostAdapter } from './in-process-engine-host-adapter';
import type { EngineHost } from '@/engine/host/engine-host';
import { createProtocolError } from '@/shared/messaging/protocol';
import type {
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineStatusResult,
} from '@/shared/messaging/messages';

function createFakeEngineHost() {
	const calls: string[] = [];
	let initializeResult: EngineInitializeResult = { initialized: true, loadedModelIds: [] };
	const disposeReasons: Array<EngineDisposePayload['reason']> = [];

	const host: EngineHost = {
		initialize: async () => {
			calls.push('initialize');
			return initializeResult;
		},
		dispose: async (payload) => {
			calls.push(`dispose:${payload.reason ?? 'none'}`);
			disposeReasons.push(payload.reason);
			return { disposed: true } satisfies EngineDisposeResult;
		},
		loadModel: async (payload) => {
			calls.push(`loadModel:${payload.modelId}`);
			return { modelId: payload.modelId, reused: false };
		},
		unloadModel: async (payload) => {
			calls.push(`unloadModel:${payload.modelId}`);
			return { unloaded: true };
		},
		translate: async (payload, options) => {
			calls.push(`translate:${options?.requestId ?? 'none'}`);
			return {
				segments: payload.segments.map((text, index) => ({
					index,
					text,
					sentences: [],
				})),
			};
		},
		cancelTranslation: async (payload) => {
			calls.push(`cancelTranslation:${payload.targetRequestId}`);
			return { cancelled: true };
		},
		getStatus: () => {
			calls.push('getStatus');
			return { status: 'ready', loadedModelIds: [] } satisfies EngineStatusResult;
		},
		onStatusChanged: () => {
			calls.push('onStatusChanged');
			return () => {};
		},
		destroy: async () => {
			calls.push('destroy');
		},
	};

	return {
		host,
		calls,
		setInitializeResult: (result: EngineInitializeResult) => {
			initializeResult = result;
		},
		getDisposeReasons: () => disposeReasons,
	};
}

describe('createInProcessEngineHostAdapter', () => {
	it('creates the engine host lazily on the first operation', async () => {
		let created = 0;
		const adapter = createInProcessEngineHostAdapter({
			createEngineHost: () => {
				created += 1;
				return createFakeEngineHost().host;
			},
		});

		expect(created).toBe(0);

		await adapter.getStatus();
		expect(created).toBe(1);

		await adapter.getStatus();
		expect(created).toBe(1);
	});

	it('forwards operations to the engine host', async () => {
		const { host, calls } = createFakeEngineHost();
		const adapter = createInProcessEngineHostAdapter({ createEngineHost: () => host });

		await expect(adapter.initialize()).resolves.toEqual({ initialized: true, loadedModelIds: [] });
		await expect(adapter.dispose({ reason: 'idle' })).resolves.toEqual({ disposed: true });
		await expect(adapter.getStatus()).resolves.toEqual({ status: 'ready', loadedModelIds: [] });
		await expect(
			adapter.loadModel({
				modelId: 'en-es',
				revision: 'rev-1',
				sourceLanguage: 'en',
				targetLanguage: 'es',
			}),
		).resolves.toEqual({ modelId: 'en-es', reused: false });
		await expect(adapter.unloadModel({ modelId: 'en-es' })).resolves.toEqual({ unloaded: true });
		await expect(
			adapter.translate({ modelIds: ['en-es'], segments: ['Hello'] }, { requestId: 'req-1' }),
		).resolves.toEqual({ segments: [{ index: 0, text: 'Hello', sentences: [] }] });
		await expect(adapter.cancelTranslation({ targetRequestId: 'req-1' })).resolves.toEqual({
			cancelled: true,
		});

		expect(calls).toEqual([
			'initialize',
			'dispose:idle',
			'getStatus',
			'loadModel:en-es',
			'unloadModel:en-es',
			'translate:req-1',
			'cancelTranslation:req-1',
		]);
	});

	it('propagates engine host failures without wrapping', async () => {
		const adapter = createInProcessEngineHostAdapter({
			createEngineHost: () => ({
				initialize: () =>
					Promise.reject(
						createProtocolError('ENGINE_INITIALIZATION_FAILED', 'The worker failed to start.'),
					),
				dispose: async () => ({ disposed: true }),
				loadModel: async () => ({ modelId: 'deen', reused: false }),
				unloadModel: async () => ({ unloaded: false }),
				translate: async () => ({ segments: [] }),
				cancelTranslation: async () => ({ cancelled: false }),
				getStatus: () => ({ status: 'error', loadedModelIds: [] }),
				onStatusChanged: () => () => {},
				destroy: async () => {},
			}),
		});

		await expect(adapter.initialize()).rejects.toMatchObject({
			code: 'ENGINE_INITIALIZATION_FAILED',
		});
	});

	it('disposes with a shutdown reason and destroys the host on adapter destroy', async () => {
		const { host, calls, getDisposeReasons } = createFakeEngineHost();
		const adapter = createInProcessEngineHostAdapter({ createEngineHost: () => host });

		await adapter.initialize();
		await adapter.destroy();

		expect(calls).toEqual(['initialize', 'dispose:shutdown', 'destroy']);
		expect(getDisposeReasons()).toEqual(['shutdown']);

		await expect(adapter.initialize()).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
		await expect(adapter.dispose({})).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
		await expect(adapter.getStatus()).resolves.toEqual({
			status: 'uninitialized',
			loadedModelIds: [],
		});
		await expect(adapter.destroy()).resolves.toBeUndefined();
	});

	it('reports uninitialized from a destroyed adapter without a host', async () => {
		const adapter = createInProcessEngineHostAdapter({
			createEngineHost: () => createFakeEngineHost().host,
		});

		await adapter.destroy();

		expect(await adapter.getStatus()).toEqual({ status: 'uninitialized', loadedModelIds: [] });
	});
});
