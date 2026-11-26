import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import type { ModelManager } from '@/background/models/model-manager';
import { createModelUsageCoordinator } from '@/background/models/model-usage-coordinator';
import type { ModelStatus } from '@/shared/messaging';
import type { WorkerTranslateResult } from '@/shared/engine-contracts';
import { createModelCatalog } from '@/models/catalog';
import type { ModelCatalogApi } from '@/models/catalog';
import { createTestCatalogRaw, createTestModelRaw } from '@/models/testing';
import { EMPTY_SNAPSHOT, composeSnapshot } from '@/overlay/snapshot';
import { SENTENCE_SPANS_MAPPER } from '@/overlay/mappers/sentence-spans';
import { createTestRule, sentenceRanges } from '@/overlay/testing';
import type { OverlaySnapshot } from '@/overlay/types';
import type { TranslationStartPayload } from '@/shared/messaging/messages';

import { describe, expect, it, vi } from 'vitest';

import { createTranslationService } from './translation-service';
import { NO_RULES_OVERLAY_PROVIDER } from './overlay-provider';
import type { OverlayProvider } from './overlay-provider';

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
		onTranslate?: () => Promise<WorkerTranslateResult>;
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

function createSnapshotProvider(rules: OverlaySnapshot['rules']): OverlayProvider {
	return {
		snapshot: async () =>
			composeSnapshot({ builtins: rules, userRules: [], revision: rules.length }),
		mapper: SENTENCE_SPANS_MAPPER,
	};
}

function createHarness(
	options: {
		catalogModels?: unknown[];
		checkModelStatus?: ModelStatus;
		engine?: Parameters<typeof createFakeEngineAdapter>[0];
		overlay?: OverlayProvider;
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
		overlay: options.overlay ?? NO_RULES_OVERLAY_PROVIDER,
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

describe('translation overlay seam', () => {
	it('answers a full-segment rule without initializing the engine or leasing a model', async () => {
		const rule = createTestRule('u-hello', 'Hello, world!', '¡Hola, mundo!', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		const snapshot = composeSnapshot({ builtins: [rule], userRules: [], revision: 1 });
		const { service, engineAdapter, modelManager, usageCoordinator } = createHarness({
			overlay: { snapshot: async () => snapshot, mapper: SENTENCE_SPANS_MAPPER },
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(result).toEqual({
			translatedText: '¡Hola, mundo!',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: [] },
			dictionaryFingerprint: snapshot.fingerprint,
			overlayAppliedCount: 1,
			overlaySource: 'rule',
		});
		expect(engineAdapter.initialize).not.toHaveBeenCalled();
		expect(engineAdapter.loadModel).not.toHaveBeenCalled();
		expect(engineAdapter.translate).not.toHaveBeenCalled();
		expect(modelManager.checkModel).not.toHaveBeenCalled();
		expect(usageCoordinator.leasedModelIds().size).toBe(0);
	});

	it('matches a full-segment rule whatever the source case is', async () => {
		const { service, engineAdapter } = createHarness({
			overlay: createSnapshotProvider([
				createTestRule('u-hello', 'hello, WORLD!', '¡hola, MUNDO!', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			]),
		});

		const result = await service.start(startPayload({ text: '  Hello, world!  ' }), {
			requestId: 'req-1',
		});

		expect(result.translatedText).toBe('¡hola, MUNDO!');
		expect(engineAdapter.translate).not.toHaveBeenCalled();
	});

	it('keeps the source casing of the matched phrase when the rule asks for it', async () => {
		const { service } = createHarness({
			overlay: createSnapshotProvider([
				createTestRule('u-skip', 'skip', 'Пропустить', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
					targetCase: 'match_source',
				}),
			]),
		});

		const result = await service.start(startPayload({ text: 'SKIP' }), { requestId: 'req-1' });

		expect(result.translatedText).toBe('ПРОПУСТИТЬ');
	});

	it('takes one snapshot per request, before the engine runs', async () => {
		const order: string[] = [];
		const { service, engineAdapter } = createHarness({
			overlay: {
				snapshot: async () => {
					order.push('snapshot');

					return EMPTY_SNAPSHOT;
				},
				mapper: SENTENCE_SPANS_MAPPER,
			},
			engine: {
				onInitialize: async () => {
					order.push('initialize');

					return { initialized: true, loadedModelIds: [] };
				},
			},
		});

		await service.start(startPayload(), { requestId: 'req-1' });

		expect(order).toEqual(['snapshot', 'initialize']);
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
	});

	it('translates normally when the overlay cannot answer', async () => {
		const { service, engineAdapter } = createHarness({
			overlay: {
				snapshot: async () => {
					throw new Error('The dictionary store is unavailable.');
				},
				mapper: SENTENCE_SPANS_MAPPER,
			},
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(result.translatedText).toBe('Hello, world!');
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
		expect(Object.keys(result).sort()).toEqual([
			'route',
			'sourceLanguage',
			'targetLanguage',
			'translatedText',
		]);
	});

	it('translates normally when the overlay reports no snapshot', async () => {
		const snapshot = vi.fn(async () => null);
		const { service, engineAdapter } = createHarness({
			overlay: { snapshot, mapper: SENTENCE_SPANS_MAPPER },
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(result.translatedText).toBe('Hello, world!');
		expect(snapshot).toHaveBeenCalledTimes(1);
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
		expect(result.dictionaryFingerprint).toBeUndefined();
		expect(result.overlaySource).toBeUndefined();
	});

	it('leaves the engine output alone for a rule that only covers part of the segment', async () => {
		const snapshot = composeSnapshot({
			builtins: [
				createTestRule('u-hello', 'Hello', '¡Hola!', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			],
			userRules: [],
			revision: 1,
		});
		const { service, engineAdapter } = createHarness({
			overlay: { snapshot: async () => snapshot, mapper: SENTENCE_SPANS_MAPPER },
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(result.translatedText).toBe('Hello, world!');
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
		expect(result).toEqual({
			translatedText: 'Hello, world!',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: ['en-es'] },
			dictionaryFingerprint: snapshot.fingerprint,
			overlayAppliedCount: 0,
			overlaySource: 'engine',
		});
	});

	it('rewrites the engine sentence a rule covers entirely', async () => {
		const source = 'Skip\nSave.';
		const translated = 'Omitir\nGuardar.';
		const snapshot = composeSnapshot({
			builtins: [
				createTestRule('u-save', 'Save.', 'Guardar!', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			],
			userRules: [],
			revision: 1,
		});
		const { service, engineAdapter } = createHarness({
			overlay: { snapshot: async () => snapshot, mapper: SENTENCE_SPANS_MAPPER },
			engine: {
				onTranslate: async () => ({
					segments: [
						{
							index: 0,
							text: translated,
							sentences: sentenceRanges(['Skip\n', 'Save.'], ['Omitir\n', 'Guardar.']),
						},
					],
				}),
			},
		});

		const result = await service.start(startPayload({ text: source }), { requestId: 'req-1' });

		expect(result.translatedText).toBe('Omitir\nGuardar!');
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
		expect(result.overlaySource).toBe('engine+overlay');
		expect(result.overlayAppliedCount).toBe(1);
		expect(result.dictionaryFingerprint).toBe(snapshot.fingerprint);
	});

	it('leaves html segments untouched because the engine ranges address the markers', async () => {
		const { service, engineAdapter } = createHarness({
			overlay: createSnapshotProvider([
				createTestRule('u-hello', 'Hello, world!', '¡Hola, mundo!', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
				}),
			]),
		});

		const result = await service.start(startPayload({ format: 'html' }), { requestId: 'req-1' });

		expect(result.translatedText).toBe('Hello, world!');
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
	});

	it('ignores a rule written for the opposite direction', async () => {
		const { service, engineAdapter } = createHarness({
			overlay: createSnapshotProvider([
				createTestRule('u-back', 'Hello, world!', '¡Hola, mundo!', {
					sourceLanguage: 'es',
					targetLanguage: 'en',
				}),
			]),
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(result.translatedText).toBe('Hello, world!');
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
	});

	it('does not answer from a disabled rule', async () => {
		const { service, engineAdapter } = createHarness({
			overlay: createSnapshotProvider([
				createTestRule('u-hello', 'Hello, world!', '¡Hola, mundo!', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
					enabled: false,
				}),
			]),
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(result.translatedText).toBe('Hello, world!');
		expect(engineAdapter.translate).toHaveBeenCalledTimes(1);
	});

	it('leaves identity and unsupported requests untouched by the overlay', async () => {
		const snapshot = vi.fn(async () => EMPTY_SNAPSHOT);
		const { service } = createHarness({ overlay: { snapshot, mapper: SENTENCE_SPANS_MAPPER } });

		await service.start(startPayload({ targetLanguage: 'en' }), { requestId: 'req-1' });
		await expect(
			service.start(startPayload({ sourceLanguage: 'xx', targetLanguage: 'yy' }), {
				requestId: 'req-2',
			}),
		).rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });

		expect(snapshot).not.toHaveBeenCalled();
	});
});
