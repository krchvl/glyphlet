import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import type { ModelManager } from '@/background/models/model-manager';
import { createModelUsageCoordinator } from '@/background/models/model-usage-coordinator';
import type { ModelStatus } from '@/shared/messaging';
import { createModelCatalog } from '@/models/catalog';
import type { ModelCatalogApi } from '@/models/catalog';
import { createTestCatalogRaw, createTestModelRaw } from '@/models/testing';
import type { TranslationStartPayload } from '@/shared/messaging/messages';

import { describe, expect, it, vi } from 'vitest';

import { createTranslationService } from './translation-service';

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function createDeferred<T>(): {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (error: unknown) => void;
} {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;

	const promise = new Promise<T>((resolveInner, rejectInner) => {
		resolve = resolveInner;
		reject = rejectInner;
	});

	return { promise, resolve, reject };
}

function createFakeEngineAdapter(
	overrides: {
		onInitialize?: () => Promise<{ initialized: boolean; loadedModelIds: string[] }>;
		onTranslate?: () => Promise<{
			segments: Array<{ index: number; text: string; sentences: never[] }>;
		}>;
	} = {},
): EngineHostAdapter {
	return {
		initialize: vi.fn(
			overrides.onInitialize ??
				(async () => ({
					initialized: true,
					loadedModelIds: [],
				})),
		),
		dispose: vi.fn(async () => ({ disposed: true })),
		loadModel: vi.fn(async (payload) => ({ modelId: payload.modelId, reused: false })),
		unloadModel: vi.fn(async () => ({ unloaded: true })),
		translate: vi.fn(
			overrides.onTranslate ??
				(async (payload: { segments: string[] }) => ({
					segments: payload.segments.map((text, index) => ({ index, text, sentences: [] })),
				})),
		),
		cancelTranslation: vi.fn(async () => ({ cancelled: true })),
		getStatus: vi.fn(async (): Promise<{ status: 'ready'; loadedModelIds: string[] }> => ({
			status: 'ready',
			loadedModelIds: [],
		})),
		destroy: vi.fn(async () => {}),
	};
}

function createFakeModelManager(status: ModelStatus = 'installed'): ModelManager {
	return {
		download: vi.fn(async () => ({ operationId: 'op-1', status: 'accepted' as const })),
		cancelDownload: vi.fn(async () => ({ cancelled: false })),
		deleteModel: vi.fn(async () => ({ modelId: 'en-es', deleted: true })),
		checkModel: vi.fn(async (modelId: string) => ({
			modelId,
			available: status === 'installed',
			status,
		})),
		getOperationStatus: vi.fn(async () => ({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'downloading' as const,
			downloadedBytes: 0,
		})),
		destroy: vi.fn(async () => {}),
	};
}

function createHarness(
	options: {
		catalogModels?: unknown[];
		checkModelStatus?: ModelStatus;
		engine?: Parameters<typeof createFakeEngineAdapter>[0];
	} = {},
) {
	const catalogResult = createModelCatalog(
		createTestCatalogRaw({ models: options.catalogModels ?? [createTestModelRaw()] }),
	);

	if (!catalogResult.success) {
		throw new Error('The test catalog failed validation.');
	}

	const catalog: ModelCatalogApi = catalogResult.data;
	const engineAdapter = createFakeEngineAdapter(options.engine);
	const modelManager = createFakeModelManager(options.checkModelStatus);
	const usageCoordinator = createModelUsageCoordinator();

	const service = createTranslationService({
		catalog,
		modelManager,
		engineAdapter,
		usageCoordinator,
	});

	return { service, catalog, engineAdapter, modelManager, usageCoordinator };
}

function startPayload(overrides: Partial<TranslationStartPayload> = {}): TranslationStartPayload {
	return {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		segmentId: 'seg-1',
		format: 'text',
		generation: 0,
		text: 'Hello, world!',
		...overrides,
	};
}

describe('createTranslationService', () => {
	it('returns the input for an identity pair without touching the engine', async () => {
		const { service, engineAdapter } = createHarness();

		const result = await service.start(startPayload({ targetLanguage: 'en' }), {
			requestId: 'req-1',
		});

		expect(result).toEqual({
			translatedText: 'Hello, world!',
			sourceLanguage: 'en',
			targetLanguage: 'en',
			route: { languages: ['en', 'en'], modelIds: [] },
		});
		expect(engineAdapter.initialize).not.toHaveBeenCalled();
		expect(engineAdapter.translate).not.toHaveBeenCalled();
	});

	it('translates via the direct route and correlates the worker request by requestId', async () => {
		const { service, engineAdapter, catalog } = createHarness();
		const revision = catalog.findModel('en-es')!.revision;

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(engineAdapter.initialize).toHaveBeenCalledTimes(1);
		expect(engineAdapter.loadModel).toHaveBeenCalledWith({
			modelId: 'en-es',
			revision,
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		expect(engineAdapter.translate).toHaveBeenCalledWith(
			{
				modelIds: ['en-es'],
				segments: ['Hello, world!'],
				options: { html: false },
			},
			{ requestId: 'req-1' },
		);
		expect(result).toEqual({
			translatedText: 'Hello, world!',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: ['en-es'] },
		});
	});

	it('enables Bergamot HTML processing only for html segments', async () => {
		const { service, engineAdapter } = createHarness();

		await service.start(startPayload({ format: 'html' }), { requestId: 'req-html' });

		expect(engineAdapter.translate).toHaveBeenCalledWith(
			{
				modelIds: ['en-es'],
				segments: ['Hello, world!'],
				options: { html: true },
			},
			{ requestId: 'req-html' },
		);
	});

	it('correlates the result segment by explicit index, not array order', async () => {
		const { service } = createHarness({
			engine: {
				onTranslate: async () => ({
					segments: [
						{ index: 0, text: 'Hola', sentences: [] },
						{ index: 1, text: 'mundo', sentences: [] },
					],
				}),
			},
		});

		await expect(service.start(startPayload(), { requestId: 'req-1' })).rejects.toMatchObject({
			code: 'TRANSLATION_FAILED',
		});
	});

	it('rejects TRANSLATION_FAILED when the result lacks index 0', async () => {
		const { service } = createHarness({
			engine: {
				onTranslate: async () => ({
					segments: [{ index: 1, text: 'Hola', sentences: [] }],
				}),
			},
		});

		await expect(service.start(startPayload(), { requestId: 'req-1' })).rejects.toMatchObject({
			code: 'TRANSLATION_FAILED',
		});
	});

	it('fails with MODEL_NOT_FOUND and skips the engine when the model is not installed', async () => {
		const { service, engineAdapter } = createHarness({ checkModelStatus: 'not_installed' });

		await expect(service.start(startPayload(), { requestId: 'req-1' })).rejects.toMatchObject({
			code: 'MODEL_NOT_FOUND',
			details: { models: [{ modelId: 'en-es', status: 'not_installed' }] },
		});
		expect(engineAdapter.initialize).not.toHaveBeenCalled();
		expect(engineAdapter.loadModel).not.toHaveBeenCalled();
	});

	it('surfaces a download in progress through the availability details', async () => {
		const { service } = createHarness({ checkModelStatus: 'downloading' });

		await expect(service.start(startPayload(), { requestId: 'req-1' })).rejects.toMatchObject({
			code: 'MODEL_NOT_FOUND',
			details: { models: [{ modelId: 'en-es', status: 'downloading' }] },
		});
	});

	it('rejects UNSUPPORTED_LANGUAGE_PAIR for a pair outside the catalog', async () => {
		const { service } = createHarness();

		await expect(
			service.start(startPayload({ sourceLanguage: 'en', targetLanguage: 'zz' }), {
				requestId: 'req-1',
			}),
		).rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });
	});

	it('rejects UNSUPPORTED_ROUTE when the pair is pivot-only', async () => {
		const { service } = createHarness({
			catalogModels: [createTestModelRaw({ id: 'en-fr' }), createTestModelRaw({ id: 'fr-es' })],
			checkModelStatus: 'installed',
		});

		await expect(
			service.start(startPayload({ sourceLanguage: 'en', targetLanguage: 'es' }), {
				requestId: 'req-1',
			}),
		).rejects.toMatchObject({
			code: 'UNSUPPORTED_ROUTE',
			details: { reason: 'pivot' },
		});
	});

	it('rejects REQUEST_CANCELLED when cancelled during engine initialization', async () => {
		const initialize = createDeferred<{ initialized: boolean; loadedModelIds: string[] }>();
		const { service, engineAdapter } = createHarness({
			engine: { onInitialize: () => initialize.promise },
		});

		const start = service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();

		await expect(service.cancel({ targetRequestId: 'req-1', reason: 'user' })).resolves.toEqual({
			cancelled: true,
		});

		initialize.resolve({ initialized: true, loadedModelIds: [] });

		await expect(start).rejects.toMatchObject({
			code: 'REQUEST_CANCELLED',
			details: { targetRequestId: 'req-1' },
		});
		expect(engineAdapter.loadModel).not.toHaveBeenCalled();
		expect(engineAdapter.translate).not.toHaveBeenCalled();
	});

	it('delegates the cancel to the worker while the request is translating', async () => {
		const translate = createDeferred<{
			segments: Array<{ index: number; text: string; sentences: never[] }>;
		}>();
		const { service, engineAdapter } = createHarness({
			engine: { onTranslate: () => translate.promise },
		});

		const start = service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();

		await expect(service.cancel({ targetRequestId: 'req-1', reason: 'user' })).resolves.toEqual({
			cancelled: true,
		});
		expect(engineAdapter.cancelTranslation).toHaveBeenCalledWith({
			targetRequestId: 'req-1',
			reason: 'user',
		});

		translate.resolve({ segments: [{ index: 0, text: 'Hola', sentences: [] }] });

		await expect(start).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
	});

	it('re-applies a cancellation that raced ahead of the translate delivery', async () => {
		const translate = createDeferred<{
			segments: Array<{ index: number; text: string; sentences: never[] }>;
		}>();
		const { service, engineAdapter } = createHarness({
			engine: { onTranslate: () => translate.promise },
		});

		const start = service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();

		await service.cancel({ targetRequestId: 'req-1', reason: 'user' });
		await flushAsync();

		// One call from the cancel handler and one re-applied after the translate
		// request was handed to the adapter.
		expect(engineAdapter.cancelTranslation).toHaveBeenCalledTimes(2);

		translate.resolve({ segments: [{ index: 0, text: 'Hola', sentences: [] }] });

		await expect(start).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
	});

	it('keeps repeated cancels answered with cancelled:true after a lost response', async () => {
		const initialize = createDeferred<{ initialized: boolean; loadedModelIds: string[] }>();
		const { service } = createHarness({
			engine: { onInitialize: () => initialize.promise },
		});

		const start = service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();

		await expect(service.cancel({ targetRequestId: 'req-1' })).resolves.toEqual({
			cancelled: true,
		});

		initialize.resolve({ initialized: true, loadedModelIds: [] });
		await expect(start).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

		await expect(service.cancel({ targetRequestId: 'req-1' })).resolves.toEqual({
			cancelled: true,
		});
	});

	it('refuses a cancellation from a caller that does not own the operation', async () => {
		const { service } = createHarness();

		const translation = service.start(startPayload(), {
			requestId: 'req-1',
			ownerKey: 'tab:7:frame:0',
		});

		await vi.waitFor(() => {
			expect(service.cancel).toBeDefined();
		});

		const foreign = await service.cancel(
			{ targetRequestId: 'req-1' },
			{ ownerKey: 'tab:8:frame:0' },
		);

		expect(foreign).toEqual({ cancelled: false });

		const owned = await service.cancel({ targetRequestId: 'req-1' }, { ownerKey: 'tab:7:frame:0' });

		expect(owned).toEqual({ cancelled: true });

		await expect(translation).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
	});

	it('answers cancelled:false for an unknown request', async () => {
		const { service } = createHarness();

		await expect(service.cancel({ targetRequestId: 'missing' })).resolves.toEqual({
			cancelled: false,
		});
	});

	it('unloads least recently used models beyond the cap and skips leased ones', async () => {
		const { service, engineAdapter, usageCoordinator } = createHarness();

		engineAdapter.getStatus = vi.fn(async () => ({
			status: 'ready' as const,
			loadedModelIds: ['m1', 'm2', 'm3', 'm4', 'en-es'],
		}));

		const held = await usageCoordinator.acquire(['m1']);

		await service.start(startPayload(), { requestId: 'req-1' });

		await vi.waitFor(() => {
			expect(engineAdapter.unloadModel).toHaveBeenCalled();
		});

		expect(engineAdapter.unloadModel).toHaveBeenCalledWith({ modelId: 'm2' });
		expect(engineAdapter.unloadModel).not.toHaveBeenCalledWith({ modelId: 'm1' });
		expect(engineAdapter.unloadModel).not.toHaveBeenCalledWith({ modelId: 'en-es' });

		held.release();
	});

	it('coordinates with model deletion: deletion drains after the translation lease', async () => {
		const translate = createDeferred<{
			segments: Array<{ index: number; text: string; sentences: never[] }>;
		}>();
		const { service, usageCoordinator } = createHarness({
			engine: { onTranslate: () => translate.promise },
		});

		const start = service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();

		let deletionDrained = false;
		const deletion = usageCoordinator.beginDeletion('en-es').then(() => {
			deletionDrained = true;
		});

		await flushAsync();
		expect(deletionDrained).toBe(false);

		translate.resolve({ segments: [{ index: 0, text: 'Hola', sentences: [] }] });
		await start;

		await expect(deletion).resolves.toBeUndefined();
		expect(deletionDrained).toBe(true);
	});

	it('rejects a translation while its model is being deleted', async () => {
		const { service, usageCoordinator } = createHarness();

		const deletion = usageCoordinator.beginDeletion('en-es');

		await expect(service.start(startPayload(), { requestId: 'req-1' })).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
		});

		usageCoordinator.endDeletion('en-es');
		await deletion;

		await expect(service.start(startPayload(), { requestId: 'req-2' })).resolves.toEqual(
			expect.objectContaining({ translatedText: 'Hello, world!' }),
		);
	});
});
