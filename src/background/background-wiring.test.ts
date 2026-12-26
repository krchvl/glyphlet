import { describe, expect, it, vi } from 'vitest';

import { createBackgroundServices } from './background-wiring';
import type { BackgroundServices, BackgroundServicesDependencies } from './background-wiring';
import { createBackgroundController } from './background-controller';
import type { BackgroundController } from './background-controller';
import { createBackgroundSenderPolicy } from './sender-policy';
import { createInProcessEngineHostAdapter } from './engine/in-process-engine-host-adapter';
import type { EngineHostAdapter } from './engine/engine-host-adapter';
import { createModelManager } from './models/model-manager';
import type { ModelManager } from './models/model-manager';
import { createModelRepository } from './models/persistence/model-repository';
import { createTestDictionaryDatabase } from './dictionaries/testing';
import { createMessageRouter } from './message-router';
import type { MessageRouter } from './message-router';
import { createDefaultZstdDecoder } from './models/download/zstd/zstd-decoder-factory';
import { createOperationRepository } from '@/background/operations/operation.repository';
import { openDatabase, requestToPromise } from '@/background/storage/model-database';
import {
	MODEL_DB_VERSION,
	MODEL_STAGING_CHUNK_STORE,
	upgradeModelDatabase,
} from '@/background/storage/model-database';
import { createEngineHost } from '@/engine/host/engine-host';
import type { WorkerOutboundMessage } from '@/engine/protocol';
import catalogData from '@/models/catalog.json';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import type { EngineStatusResult } from '@/shared/messaging';

let nextHarnessId = 0;

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type WorkerRequest = {
	type: string;
	requestId: string;
	payload: Record<string, unknown>;
};

function answerFor(request: WorkerRequest): unknown {
	switch (request.type) {
		case 'init':
			return { status: 'ready' };
		case 'dispose':
			return { disposed: true };
		case 'loadModel':
			return { modelId: request.payload['modelId'], reused: false };
		case 'unloadModel':
			return { unloaded: false };
		default:
			return {};
	}
}

// Answers every engine request with a canned success result, so the composition
// test exercises the real EngineHost and adapter without loading a WASM runtime.
class AutoAnsweringWorker {
	onmessage: ((event: MessageEvent<WorkerOutboundMessage>) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	onmessageerror: ((event: MessageEvent) => void) | null = null;

	postMessage(message: unknown): void {
		const request = message as WorkerRequest;

		queueMicrotask(() => {
			this.onmessage?.({
				data: {
					type: 'response',
					requestId: request.requestId,
					requestType: request.type,
					result: { success: true, data: answerFor(request) },
				},
			} as MessageEvent<WorkerOutboundMessage>);
		});
	}

	terminate(): void {}

	addEventListener(): void {}

	removeEventListener(): void {}

	dispatchEvent(): boolean {
		return true;
	}
}

function createAutoAnsweringAdapter(): EngineHostAdapter {
	return createInProcessEngineHostAdapter({
		createEngineHost: () =>
			createEngineHost({
				workerFactory: () => new AutoAnsweringWorker() as unknown as Worker,
				readModelFiles: async () => [
					{ role: 'model', data: new ArrayBuffer(8) },
					{ role: 'lex', data: new ArrayBuffer(4) },
					{ role: 'vocab', data: new ArrayBuffer(2) },
				],
				timeouts: { init: 5_000, dispose: 2_000, loadModel: 5_000 },
			}),
	});
}

function createAdapterStub(): EngineHostAdapter {
	return {
		initialize: vi.fn(async () => ({ initialized: true, loadedModelIds: [] })),
		dispose: vi.fn(async () => ({ disposed: true })),
		loadModel: vi.fn(async () => ({ modelId: 'en-es', reused: false })),
		unloadModel: vi.fn(async () => ({ unloaded: false })),
		translate: vi.fn(async () => ({ segments: [] })),
		cancelTranslation: vi.fn(async () => ({ cancelled: false })),
		getStatus: vi.fn(async (): Promise<EngineStatusResult> => ({
			status: 'uninitialized',
			loadedModelIds: [],
		})),
		destroy: vi.fn(async () => {}),
	};
}

function createManagerStub(): ModelManager {
	return {
		download: vi.fn(async () => ({ operationId: 'op-1', status: 'accepted' as const })),
		cancelDownload: vi.fn(async () => ({ cancelled: true })),
		deleteModel: vi.fn(async () => ({ modelId: 'en-es', deleted: true })),
		checkModel: vi.fn(async () => ({
			modelId: 'en-es',
			available: true,
			status: 'installed' as const,
		})),
		invalidateCheck: vi.fn(),
		getOperationStatus: vi.fn(async () => ({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'downloading' as const,
			downloadedBytes: 0,
		})),
		destroy: vi.fn(async () => {}),
	};
}

type WiringHarness = {
	controller: BackgroundController;
	client: ReturnType<typeof createTransport>;
	services: BackgroundServices;
	databaseName: string;
};

function createWiringDeps(
	databaseName: string,
	overrides: Partial<BackgroundServicesDependencies> = {},
): BackgroundServicesDependencies {
	return {
		catalogData,
		openDatabase: () => openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase),
		createZstdDecoder: (maxOutputBytes) => createDefaultZstdDecoder(maxOutputBytes),
		createEngineAdapter: createAutoAnsweringAdapter,
		createModelManager,
		...overrides,
	};
}

function createWiringHarness(
	overrides: Partial<BackgroundServicesDependencies> = {},
): WiringHarness {
	const databaseName = `wiring-${(nextHarnessId += 1)}`;
	const bus = createMemoryBus();
	const services = createBackgroundServices(createWiringDeps(databaseName, overrides));

	const controller = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: services.registerHandlers,
		onDestroy: services.onDestroy,
		senderPolicy: createBackgroundSenderPolicy(),
	});

	const client = createTransport(
		bus.connect({
			sender: {
				extensionId: browser.runtime.id,
				url: `${new URL(browser.runtime.getURL('/offscreen.html')).origin}/background.js`,
			},
		}),
	);

	return { controller, client, services, databaseName };
}

async function listStagedChunks(db: IDBDatabase): Promise<unknown[]> {
	const tx = db.transaction(MODEL_STAGING_CHUNK_STORE, 'readonly');

	return requestToPromise<unknown[]>(tx.objectStore(MODEL_STAGING_CHUNK_STORE).getAll());
}

describe('createBackgroundServices', () => {
	it('answers engine and model requests through the composed services', async () => {
		const { controller, client } = createWiringHarness();

		controller.start();

		await expect(client.send('engine.initialize', {})).resolves.toEqual({
			initialized: true,
			loadedModelIds: [],
		});
		await expect(client.send('engine.status', {})).resolves.toEqual({
			status: 'ready',
			loadedModelIds: [],
		});
		await expect(client.send('engine.dispose', { reason: 'shutdown' })).resolves.toEqual({
			disposed: true,
		});

		await expect(client.send('model.check', { modelId: 'en-es' })).resolves.toEqual({
			modelId: 'en-es',
			available: false,
			status: 'not_installed',
			downloadBytes: 36576277,
		});
		await expect(
			client.send('model.operation.status', { operationId: 'op-missing' }),
		).rejects.toMatchObject({ code: 'RESOURCE_UNAVAILABLE' });
		await expect(client.send('model.check', { modelId: 'xx-yy' })).rejects.toMatchObject({
			code: 'MODEL_NOT_FOUND',
		});

		client.destroy();
		await controller.destroy();
	});

	it('answers catalog.pairStatuses with per-pair model availability', async () => {
		const manager = createManagerStub();
		vi.mocked(manager.checkModel).mockImplementation(async (modelId: string) => ({
			modelId,
			available: modelId === 'en-es',
			status: modelId === 'en-es' ? ('installed' as const) : ('not_installed' as const),
			installedAt: modelId === 'en-es' ? 1_700_000_000_000 : undefined,
			installedBytes: modelId === 'en-es' ? 36_576_277 : undefined,
			downloadBytes: 36_576_277,
		}));
		const { controller, client } = createWiringHarness({ createModelManager: () => manager });

		controller.start();

		const { statuses } = await client.send('catalog.pairStatuses', {});

		expect(
			statuses.find(
				(status: { sourceLanguage: string; targetLanguage: string }) =>
					status.sourceLanguage === 'en' && status.targetLanguage === 'es',
			),
		).toEqual({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			ready: true,
			status: 'installed',
			modelIds: ['en-es'],
			installedAt: expect.any(Number),
			installedBytes: expect.any(Number),
			downloadBytes: 36576277,
		});
		expect(
			statuses.find(
				(status: { sourceLanguage: string; targetLanguage: string }) =>
					status.sourceLanguage === 'ru' && status.targetLanguage === 'en',
			)?.ready,
		).toBe(false);

		// Shared models across pairs are checked once, not once per pair.
		const checkedModelIds = vi.mocked(manager.checkModel).mock.calls.map((call) => call[0]);
		expect(new Set(checkedModelIds).size).toBe(checkedModelIds.length);

		client.destroy();
		await controller.destroy();
	});

	it('reports the pivot intermediate of the route the pair will run through', async () => {
		const manager = createManagerStub();
		vi.mocked(manager.checkModel).mockImplementation(async (modelId: string) => {
			const installed = modelId === 'uk-en' || modelId === 'en-es';

			return {
				modelId,
				available: installed,
				status: installed ? ('installed' as const) : ('not_installed' as const),
				installedBytes: installed ? 10 : undefined,
				downloadBytes: 10,
			};
		});
		const { controller, client } = createWiringHarness({ createModelManager: () => manager });

		controller.start();

		const { statuses } = await client.send('catalog.pairStatuses', {});

		expect(
			statuses.find(
				(status: { sourceLanguage: string; targetLanguage: string }) =>
					status.sourceLanguage === 'uk' && status.targetLanguage === 'es',
			),
		).toMatchObject({
			ready: true,
			status: 'installed',
			viaLanguage: 'en',
			installedBytes: 20,
		});

		client.destroy();
		await controller.destroy();
	});

	it('does not report a pair as downloading when only a shared route model is in flight', async () => {
		const manager = createManagerStub();
		vi.mocked(manager.checkModel).mockImplementation(async (modelId: string) => {
			const downloading = modelId === 'en-es';

			return {
				modelId,
				available: false,
				status: downloading ? ('downloading' as const) : ('not_installed' as const),
				operationId: downloading ? 'op-en-es' : undefined,
				downloadBytes: 10,
			};
		});
		const { controller, client } = createWiringHarness({ createModelManager: () => manager });

		controller.start();

		const { statuses } = await client.send('catalog.pairStatuses', {});
		const statusOf = (sourceLanguage: string, targetLanguage: string) =>
			statuses.find(
				(status: { sourceLanguage: string; targetLanguage: string }) =>
					status.sourceLanguage === sourceLanguage && status.targetLanguage === targetLanguage,
			);

		// The direct pair whose model is in flight is downloading.
		expect(statusOf('en', 'es')?.status).toBe('downloading');
		// The pivot pair sharing that model still misses its first leg, so it is not
		// being downloaded as a whole and must not appear as downloading.
		expect(statusOf('uk', 'es')?.status).toBe('not_installed');

		client.destroy();
		await controller.destroy();
	});

	it('reports the loaded state when every route model is in engine memory', async () => {
		const adapter = createAdapterStub();
		vi.mocked(adapter.getStatus).mockResolvedValue({
			status: 'ready',
			loadedModelIds: ['en-es'],
		});
		const { controller, client } = createWiringHarness({
			createEngineAdapter: () => adapter,
			createModelManager: () => createManagerStub(),
		});

		controller.start();

		const { statuses } = await client.send('catalog.pairStatuses', {});

		expect(
			statuses.find(
				(status: { sourceLanguage: string; targetLanguage: string }) =>
					status.sourceLanguage === 'en' && status.targetLanguage === 'es',
			)?.status,
		).toBe('loaded');

		client.destroy();
		await controller.destroy();
	});

	it('keeps the installed state when the engine status is unavailable', async () => {
		const adapter = createAdapterStub();
		vi.mocked(adapter.getStatus).mockRejectedValue(new Error('offscreen unavailable'));
		const { controller, client } = createWiringHarness({
			createEngineAdapter: () => adapter,
			createModelManager: () => createManagerStub(),
		});

		controller.start();

		const { statuses } = await client.send('catalog.pairStatuses', {});

		expect(
			statuses.find(
				(status: { sourceLanguage: string; targetLanguage: string }) =>
					status.sourceLanguage === 'en' && status.targetLanguage === 'es',
			)?.status,
		).toBe('installed');

		client.destroy();
		await controller.destroy();
	});

	it('throws before creating services when the catalog fails validation', () => {
		const createEngineAdapter = vi.fn(() => createAdapterStub());
		const { controller, client } = createWiringHarness({ catalogData: {}, createEngineAdapter });

		expect(() => controller.start()).toThrow('The bundled model catalog failed validation');
		expect(createEngineAdapter).not.toHaveBeenCalled();

		client.destroy();
	});

	it('destroys created services when a registration step fails', async () => {
		const adapter = createAdapterStub();
		const { controller, client } = createWiringHarness({
			createEngineAdapter: () => adapter,
			createModelManager: () => {
				throw new Error('manager construction failed');
			},
		});

		expect(() => controller.start()).toThrow('manager construction failed');
		await flushAsync();

		expect(adapter.destroy).toHaveBeenCalledTimes(1);

		client.destroy();
		await controller.destroy();
	});

	it('destroys both created services when a handler registration step fails', async () => {
		const adapter = createAdapterStub();
		const manager = createManagerStub();
		const { client, services } = createWiringHarness({
			createEngineAdapter: () => adapter,
			createModelManager: () => manager,
		});

		let registrationCalls = 0;
		const failingRouter = {
			registerHandler: vi.fn(() => {
				registrationCalls += 1;

				// The engine and model handlers are registered after the page
				// controls and the element-rule surface, so the failure lands past
				// every earlier registration step.
				if (registrationCalls > 12) {
					throw new Error('handler registration failed');
				}
			}),
			publish: vi.fn(async () => {}),
			destroy: vi.fn(),
		} as unknown as MessageRouter;

		expect(() => services.registerHandlers(failingRouter)).toThrow('handler registration failed');
		await flushAsync();

		expect(manager.destroy).toHaveBeenCalledTimes(1);
		expect(adapter.destroy).toHaveBeenCalledTimes(1);

		client.destroy();
	});

	it('creates a fresh service generation per start and tears it down manager-first', async () => {
		const adapters: EngineHostAdapter[] = [];
		const managers: ModelManager[] = [];

		const { controller, client } = createWiringHarness({
			createEngineAdapter: () => {
				const adapter = createAdapterStub();
				adapters.push(adapter);
				return adapter;
			},
			createModelManager: () => {
				const manager = createManagerStub();
				managers.push(manager);
				return manager;
			},
		});

		controller.start();

		await expect(client.send('engine.status', {})).resolves.toEqual({
			status: 'uninitialized',
			loadedModelIds: [],
		});
		expect(adapters).toHaveLength(1);
		expect(managers).toHaveLength(1);
		expect(adapters[0]!.getStatus).toHaveBeenCalledTimes(1);

		await controller.destroy();

		expect(vi.mocked(managers[0]!.destroy).mock.invocationCallOrder[0]!).toBeLessThan(
			vi.mocked(adapters[0]!.destroy).mock.invocationCallOrder[0]!,
		);

		controller.start();

		await expect(client.send('engine.status', {})).resolves.toEqual({
			status: 'uninitialized',
			loadedModelIds: [],
		});
		expect(adapters).toHaveLength(2);
		expect(managers).toHaveLength(2);
		expect(adapters[1]!.getStatus).toHaveBeenCalledTimes(1);
		expect(adapters[0]!.getStatus).toHaveBeenCalledTimes(1);

		client.destroy();
		await controller.destroy();
	});

	it('destroys the engine adapter even when the manager teardown fails', async () => {
		const adapter = createAdapterStub();
		const manager = createManagerStub();
		vi.mocked(manager.destroy).mockRejectedValue(new Error('manager teardown failed'));

		const { controller, client } = createWiringHarness({
			createEngineAdapter: () => adapter,
			createModelManager: () => manager,
		});

		controller.start();

		await expect(controller.destroy()).rejects.toThrow('manager teardown failed');

		expect(manager.destroy).toHaveBeenCalledTimes(1);
		expect(adapter.destroy).toHaveBeenCalledTimes(1);

		client.destroy();
	});

	it('reports both cleanup failures when the manager and adapter teardowns reject', async () => {
		const adapter = createAdapterStub();
		const manager = createManagerStub();
		vi.mocked(manager.destroy).mockRejectedValue(new Error('manager teardown failed'));
		vi.mocked(adapter.destroy).mockRejectedValue(new Error('adapter teardown failed'));

		const { controller, client } = createWiringHarness({
			createEngineAdapter: () => adapter,
			createModelManager: () => manager,
		});

		controller.start();

		await expect(controller.destroy()).rejects.toThrow(
			'Background service cleanup failed: manager teardown failed; adapter teardown failed.',
		);

		client.destroy();
	});

	it('recovers persisted operations through a fresh generation after restart', async () => {
		const { controller, client, databaseName } = createWiringHarness();
		const seedDb = await openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase);
		const operations = createOperationRepository(seedDb);
		const models = createModelRepository(seedDb);

		await operations.create({
			operationId: 'op-abandoned',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});
		await operations.update('op-abandoned', { status: 'downloading' });
		await models.appendStagingChunk({
			operationId: 'op-abandoned',
			revision: 'test-revision',
			fileId: 'file-model',
			chunkIndex: 0,
			chunkData: new Uint8Array([1, 2, 3]),
		});

		expect((await listStagedChunks(seedDb)).length).toBeGreaterThan(0);

		controller.start();
		await controller.destroy();
		controller.start();

		await expect(client.send('model.check', { modelId: 'en-es' })).resolves.toEqual({
			modelId: 'en-es',
			available: false,
			status: 'not_installed',
			downloadBytes: 36576277,
		});
		await expect(
			client.send('model.operation.status', { operationId: 'op-abandoned' }),
		).resolves.toMatchObject({
			operationId: 'op-abandoned',
			modelId: 'en-es',
			status: 'interrupted',
		});
		expect(await listStagedChunks(seedDb)).toHaveLength(0);

		client.destroy();
		await controller.destroy();
		seedDb.close();
	});

	// The policy map is Partial and a type without an entry is denied at the transport, so a handler
	// registered without one would simply be unreachable rather than fail to compile.
	it('gives every request type it registers a background sender policy', async () => {
		const databaseName = `wiring-${(nextHarnessId += 1)}`;
		const router = createMessageRouter({
			channel: createMemoryBus().connect(),
			senderPolicy: createBackgroundSenderPolicy(),
		});
		const services = createBackgroundServices(createWiringDeps(databaseName));
		const policy = createBackgroundSenderPolicy();

		services.registerHandlers(router);

		expect(router.registeredTypes().filter((type) => policy[type] === undefined)).toEqual([]);

		router.destroy();
		await services.onDestroy();
	});

	it('answers dictionary.state from the composed dictionary service', async () => {
		const db = await createTestDictionaryDatabase();
		const { controller, client } = createWiringHarness({
			openDictionaryDatabase: async () => db,
		});

		controller.start();

		const state = await client.send('dictionary.state', {});

		expect(state).toMatchObject({
			builtinDigest: expect.stringMatching(/^[0-9a-f]{16}$/),
			fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/),
			revision: 0,
			mapperId: 'sentence-spans',
			canMapPartial: false,
		});
		expect(state.ruleCount).toBeGreaterThan(0);
		expect(state.pairCount).toBe(1);

		client.destroy();
		await controller.destroy();
	});

	it('still translates when the dictionary store cannot be opened', async () => {
		const adapter = createAdapterStub();
		vi.mocked(adapter.translate).mockResolvedValue({
			segments: [{ index: 0, text: 'Hola, mundo', sentences: [] }],
		});
		const { controller, client } = createWiringHarness({
			createEngineAdapter: () => adapter,
			createModelManager: () => createManagerStub(),
			openDictionaryDatabase: async () => {
				throw new Error('The dictionary store is blocked.');
			},
		});

		controller.start();

		await expect(client.send('dictionary.state', {})).resolves.toMatchObject({
			fingerprint: 'none',
			ruleCount: 0,
			pairCount: 0,
		});
		await expect(
			client.send('translation.text.start', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				text: 'Hello, world',
			}),
		).resolves.toMatchObject({ translatedText: 'Hola, mundo' });

		client.destroy();
		await controller.destroy();
	});
});
