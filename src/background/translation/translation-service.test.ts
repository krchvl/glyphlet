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
import { createProtocolError } from '@/shared/messaging/protocol';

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
		onTranslate?: (payload: { segments: string[] }) => Promise<WorkerTranslateResult>;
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

function createFakeModelManager(
	status: ModelStatus | Record<string, ModelStatus> = 'installed',
): ModelManager {
	const statusFor = (modelId: string): ModelStatus =>
		typeof status === 'string' ? status : (status[modelId] ?? 'installed');

	return {
		download: vi.fn(async () => ({ operationId: 'op-1', status: 'accepted' as const })),
		cancelDownload: vi.fn(async () => ({ cancelled: false })),
		deleteModel: vi.fn(async () => ({ modelId: 'en-es', deleted: true })),
		checkModel: vi.fn(async (modelId: string) => ({
			modelId,
			available: statusFor(modelId) === 'installed',
			status: statusFor(modelId),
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
		checkModelStatus?: ModelStatus | Record<string, ModelStatus>;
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

	it('reuses the initialized engine and the loaded models across requests', async () => {
		const { service, engineAdapter } = createHarness();

		await service.start(startPayload({ text: 'First segment.' }), { requestId: 'req-1' });
		await service.start(startPayload({ text: 'Second segment.' }), { requestId: 'req-2' });

		expect(engineAdapter.initialize).toHaveBeenCalledTimes(1);
		expect(engineAdapter.loadModel).toHaveBeenCalledTimes(1);
		expect(engineAdapter.getStatus).not.toHaveBeenCalled();
		expect(engineAdapter.translate).toHaveBeenCalledTimes(2);
	});

	it('reinitializes and reloads when the engine is no longer ready', async () => {
		const { service, engineAdapter } = createHarness();

		await service.start(startPayload({ text: 'First segment.' }), { requestId: 'req-1' });

		vi.mocked(engineAdapter.translate).mockRejectedValueOnce(
			createProtocolError('ENGINE_NOT_READY', 'The engine is not ready.'),
		);

		const result = await service.start(startPayload({ text: 'After a crash.' }), {
			requestId: 'req-2',
		});

		expect(result.translatedText).toBe('After a crash.');
		expect(engineAdapter.initialize).toHaveBeenCalledTimes(2);
		expect(engineAdapter.loadModel).toHaveBeenCalledTimes(2);
		expect(engineAdapter.translate).toHaveBeenCalledTimes(3);
	});

	it('reloads a model the worker no longer has', async () => {
		const { service, engineAdapter } = createHarness();

		await service.start(startPayload({ text: 'First segment.' }), { requestId: 'req-1' });

		vi.mocked(engineAdapter.translate).mockRejectedValueOnce(
			createProtocolError('MODEL_NOT_FOUND', 'The model is not loaded.', { retryable: false }),
		);

		const result = await service.start(startPayload({ text: 'Second segment.' }), {
			requestId: 'req-2',
		});

		expect(result.translatedText).toBe('Second segment.');
		expect(engineAdapter.initialize).toHaveBeenCalledTimes(1);
		expect(engineAdapter.unloadModel).toHaveBeenCalledWith({ modelId: 'en-es' });
		expect(engineAdapter.loadModel).toHaveBeenCalledTimes(2);
	});

	it('loads a model again after an availability check reports it missing', async () => {
		const { service, engineAdapter, modelManager } = createHarness();

		await service.start(startPayload({ text: 'First segment.' }), { requestId: 'req-1' });
		expect(engineAdapter.loadModel).toHaveBeenCalledTimes(1);

		vi.mocked(modelManager.checkModel).mockResolvedValueOnce({
			modelId: 'en-es',
			available: false,
			status: 'not_installed',
		});

		await expect(
			service.start(startPayload({ text: 'Second segment.' }), { requestId: 'req-2' }),
		).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
		expect(engineAdapter.loadModel).toHaveBeenCalledTimes(1);

		await service.start(startPayload({ text: 'Third segment.' }), { requestId: 'req-3' });

		expect(engineAdapter.loadModel).toHaveBeenCalledTimes(2);
		expect(engineAdapter.initialize).toHaveBeenCalledTimes(1);
	});

	it('invalidates the availability answer when a load fails', async () => {
		const { service, engineAdapter, modelManager } = createHarness();

		vi.mocked(engineAdapter.loadModel).mockRejectedValueOnce(new Error('bad weights'));

		await expect(service.start(startPayload(), { requestId: 'req-1' })).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
		});

		expect(modelManager.invalidateCheck).toHaveBeenCalledWith('en-es');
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

	it('rejects a result carrying more segments than the request sent', async () => {
		const { service } = createHarness({
			engine: {
				onTranslate: async () => ({
					segments: [
						{ index: 1, text: 'mundo', sentences: [] },
						{ index: 0, text: 'Hola', sentences: [] },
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

	it('translates a pivot-only pair in leg order through one lease', async () => {
		const calls: string[] = [];
		const { service, engineAdapter, catalog } = createHarness({
			catalogModels: [createTestModelRaw({ id: 'en-fr' }), createTestModelRaw({ id: 'fr-es' })],
			engine: {
				onTranslate: async (payload) => {
					calls.push(payload.segments[0]!);
					return {
						segments: [
							{
								index: 0,
								text: payload.segments[0] === 'Hello, world!' ? 'Bonjour, monde!' : 'Hola, mundo!',
								sentences: [],
							},
						],
					};
				},
			},
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(calls).toEqual(['Hello, world!', 'Bonjour, monde!']);
		expect(engineAdapter.loadModel).toHaveBeenNthCalledWith(1, {
			modelId: 'en-fr',
			revision: catalog.findModel('en-fr')!.revision,
			sourceLanguage: 'en',
			targetLanguage: 'fr',
		});
		expect(engineAdapter.loadModel).toHaveBeenNthCalledWith(2, {
			modelId: 'fr-es',
			revision: catalog.findModel('fr-es')!.revision,
			sourceLanguage: 'fr',
			targetLanguage: 'es',
		});
		expect(result).toEqual({
			translatedText: 'Hola, mundo!',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'fr', 'es'], modelIds: ['en-fr', 'fr-es'] },
		});
	});

	it('falls through a missing direct route to a ready pivot route', async () => {
		const { service, engineAdapter } = createHarness({
			catalogModels: [
				createTestModelRaw({ id: 'en-es' }),
				createTestModelRaw({ id: 'en-fr' }),
				createTestModelRaw({ id: 'fr-es' }),
			],
			checkModelStatus: { 'en-es': 'not_installed' },
			engine: {
				onTranslate: async (payload) => ({
					segments: [{ index: 0, text: `t(${payload.segments[0]})`, sentences: [] }],
				}),
			},
		});

		const result = await service.start(startPayload(), { requestId: 'req-1' });

		expect(result.route.modelIds).toEqual(['en-fr', 'fr-es']);
		expect(engineAdapter.loadModel).toHaveBeenCalledTimes(2);
	});

	it('aggregates missing models of every candidate', async () => {
		const { service } = createHarness({
			catalogModels: [createTestModelRaw({ id: 'en-fr' }), createTestModelRaw({ id: 'fr-es' })],
			checkModelStatus: 'not_installed',
		});

		await expect(service.start(startPayload(), { requestId: 'req-1' })).rejects.toMatchObject({
			code: 'MODEL_NOT_FOUND',
			details: {
				models: [
					{ modelId: 'en-fr', status: 'not_installed' },
					{ modelId: 'fr-es', status: 'not_installed' },
				],
			},
		});
	});

	it('retries a corrupt direct model through the pivot candidate', async () => {
		const harness = createHarness({
			catalogModels: [
				createTestModelRaw({ id: 'en-es' }),
				createTestModelRaw({ id: 'en-fr' }),
				createTestModelRaw({ id: 'fr-es' }),
			],
			checkModelStatus: { 'en-es': 'corrupted' },
		});
		vi.mocked(harness.engineAdapter.loadModel).mockImplementation(async (payload) => {
			if (payload.modelId === 'en-es') {
				throw new Error('corrupted model bytes');
			}

			return { modelId: payload.modelId, reused: false };
		});

		const result = await harness.service.start(startPayload(), { requestId: 'req-1' });

		expect(result.route.modelIds).toEqual(['en-fr', 'fr-es']);
	});

	it('falls through a load failure to the next candidate', async () => {
		const harness = createHarness({
			catalogModels: [
				createTestModelRaw({ id: 'en-es' }),
				createTestModelRaw({ id: 'en-fr' }),
				createTestModelRaw({ id: 'fr-es' }),
			],
		});
		vi.mocked(harness.engineAdapter.loadModel).mockImplementation(async (payload) => {
			if (payload.modelId === 'en-es') {
				throw new Error('corrupt shard');
			}

			return { modelId: payload.modelId, reused: false };
		});

		const result = await harness.service.start(startPayload(), { requestId: 'req-1' });

		expect(result.route.modelIds).toEqual(['en-fr', 'fr-es']);
		expect(harness.engineAdapter.translate).toHaveBeenCalledTimes(2);
	});

	it('aggregates candidate load failures into one MODEL_LOAD_FAILED', async () => {
		const harness = createHarness({
			catalogModels: [createTestModelRaw({ id: 'en-fr' }), createTestModelRaw({ id: 'fr-es' })],
		});
		vi.mocked(harness.engineAdapter.loadModel).mockRejectedValue(new Error('bad weights'));

		await expect(
			harness.service.start(startPayload(), { requestId: 'req-1' }),
		).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { reason: 'candidate-load-failure' },
		});
	});

	it('does not try the next candidate after a translation failure', async () => {
		const harness = createHarness({
			catalogModels: [
				createTestModelRaw({ id: 'en-es' }),
				createTestModelRaw({ id: 'en-fr' }),
				createTestModelRaw({ id: 'fr-es' }),
			],
			checkModelStatus: { 'en-es': 'installed' },
		});
		vi.mocked(harness.engineAdapter.translate).mockRejectedValue(new Error('worker crashed'));

		await expect(
			harness.service.start(startPayload(), { requestId: 'req-1' }),
		).rejects.toMatchObject({
			code: 'TRANSLATION_FAILED',
			details: { reason: 'engine-failure' },
		});
		expect(harness.engineAdapter.loadModel).toHaveBeenCalledTimes(1);
	});

	it('stops after a memory load failure instead of retrying candidates', async () => {
		const harness = createHarness({
			catalogModels: [
				createTestModelRaw({ id: 'en-es' }),
				createTestModelRaw({ id: 'en-fr' }),
				createTestModelRaw({ id: 'fr-es' }),
			],
		});
		vi.mocked(harness.engineAdapter.loadModel).mockRejectedValue(
			new Error('Cannot enlarge memory arrays'),
		);

		await expect(
			harness.service.start(startPayload(), { requestId: 'req-1' }),
		).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { reason: 'insufficient-memory' },
		});
		expect(harness.engineAdapter.loadModel).toHaveBeenCalledTimes(1);
	});

	it('releases the lease when the second pivot model fails to load', async () => {
		const harness = createHarness({
			catalogModels: [
				createTestModelRaw({ id: 'uk-en', sourceLanguage: 'uk', targetLanguage: 'en' }),
				createTestModelRaw({ id: 'en-es' }),
			],
		});
		vi.mocked(harness.engineAdapter.loadModel).mockImplementation(async (payload) => {
			if (payload.modelId === 'en-es') {
				throw new Error('corrupt shard');
			}

			return { modelId: payload.modelId, reused: false };
		});

		await expect(
			harness.service.start(startPayload({ sourceLanguage: 'uk' }), { requestId: 'req-1' }),
		).rejects.toMatchObject({ code: 'MODEL_LOAD_FAILED' });

		expect(harness.usageCoordinator.leasedModelIds().size).toBe(0);
		expect(harness.engineAdapter.unloadModel).not.toHaveBeenCalled();
	});

	it('answers REQUEST_CANCELLED when cancellation races a failing load', async () => {
		const load = createDeferred<{ modelId: string; reused: boolean }>();
		const harness = createHarness();
		vi.mocked(harness.engineAdapter.loadModel).mockReturnValue(load.promise);

		const start = harness.service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();

		await harness.service.cancel({ targetRequestId: 'req-1', reason: 'user' });
		load.reject(new Error('corrupt shard'));

		await expect(start).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		expect(harness.usageCoordinator.leasedModelIds().size).toBe(0);
	});

	it('does not send a stale leg cancellation after the first leg settles', async () => {
		const snapshot = composeSnapshot({
			builtins: [
				createTestRule('leg-1', 'Hello, world!', 'Bonjour!', {
					sourceLanguage: 'en',
					targetLanguage: 'fr',
				}),
			],
			userRules: [],
			revision: 1,
		});
		let serviceRef: ReturnType<typeof createTranslationService> | null = null;
		const mapper = {
			...SENTENCE_SPANS_MAPPER,
			map: (input: Parameters<typeof SENTENCE_SPANS_MAPPER.map>[0]) => {
				void serviceRef?.cancel({ targetRequestId: 'req-1', reason: 'user' });

				return SENTENCE_SPANS_MAPPER.map(input);
			},
		};
		const harness = createHarness({
			catalogModels: [createTestModelRaw({ id: 'en-fr' }), createTestModelRaw({ id: 'fr-es' })],
			overlay: { snapshot: async () => snapshot, mapper },
		});
		serviceRef = harness.service;

		await expect(
			harness.service.start(startPayload(), { requestId: 'req-1' }),
		).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

		expect(harness.engineAdapter.cancelTranslation).not.toHaveBeenCalled();
		expect(harness.engineAdapter.translate).toHaveBeenCalledTimes(1);
	});

	it('cancels only the active leg while the pivot second leg is translating', async () => {
		const second = createDeferred<{
			segments: Array<{ index: number; text: string; sentences: never[] }>;
		}>();
		let leg = 0;
		const harness = createHarness({
			catalogModels: [createTestModelRaw({ id: 'en-fr' }), createTestModelRaw({ id: 'fr-es' })],
			engine: {
				onTranslate: async () => {
					leg += 1;
					if (leg === 1) {
						return { segments: [{ index: 0, text: 'Bonjour', sentences: [] }] };
					}

					return second.promise;
				},
			},
		});

		const start = harness.service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();
		await flushAsync();

		await harness.service.cancel({ targetRequestId: 'req-1', reason: 'user' });

		expect(harness.engineAdapter.cancelTranslation).toHaveBeenCalledWith({
			targetRequestId: 'req-1:leg-2',
			reason: 'user',
		});
		expect(harness.engineAdapter.cancelTranslation).not.toHaveBeenCalledWith(
			expect.objectContaining({ targetRequestId: 'req-1' }),
		);

		second.resolve({ segments: [{ index: 0, text: 'Hola', sentences: [] }] });

		await expect(start).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
	});

	it('does not start the first leg when cancelled during preload', async () => {
		const load = createDeferred<{ modelId: string; reused: boolean }>();
		const harness = createHarness();
		vi.mocked(harness.engineAdapter.loadModel).mockReturnValue(load.promise);

		const start = harness.service.start(startPayload(), { requestId: 'req-1' });
		await flushAsync();

		await harness.service.cancel({ targetRequestId: 'req-1', reason: 'user' });
		load.resolve({ modelId: 'en-es', reused: false });

		await expect(start).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		expect(harness.engineAdapter.translate).not.toHaveBeenCalled();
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
		const order = ['en-es', 'en-fr', 'en-de', 'en-it', 'en-pt'];
		const { service, engineAdapter, usageCoordinator } = createHarness({
			catalogModels: order.map((id) => createTestModelRaw({ id })),
		});

		engineAdapter.getStatus = vi.fn(async () => ({
			status: 'ready' as const,
			loadedModelIds: [...order],
		}));

		const held = await usageCoordinator.acquire(['en-es']);

		for (const [index, modelId] of order.entries()) {
			await service.start(
				startPayload({
					targetLanguage: modelId.slice(3),
					text: `Segment ${index}`,
				}),
				{ requestId: `req-${index}` },
			);
		}

		await vi.waitFor(() => {
			expect(engineAdapter.unloadModel).toHaveBeenCalled();
		});

		expect(engineAdapter.unloadModel).toHaveBeenCalledWith({ modelId: 'en-fr' });
		expect(engineAdapter.unloadModel).not.toHaveBeenCalledWith({ modelId: 'en-es' });
		expect(engineAdapter.unloadModel).not.toHaveBeenCalledWith({ modelId: 'en-pt' });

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
	it('keeps a global word unchanged before route resolution when no pair override exists', async () => {
		const snapshot = composeSnapshot({
			builtins: [],
			userRules: [],
			keepWords: [{ id: 'keep-1', word: 'Glyphlet', normalizedWord: 'glyphlet', enabled: true }],
			revision: 1,
		});
		const { service, engineAdapter, modelManager } = createHarness({
			overlay: { snapshot: async () => snapshot, mapper: SENTENCE_SPANS_MAPPER },
		});

		const result = await service.start(
			startPayload({ sourceLanguage: 'en', targetLanguage: 'xx', text: 'GLYPHLET' }),
			{ requestId: 'req-keep' },
		);

		expect(result).toMatchObject({
			translatedText: 'GLYPHLET',
			route: { languages: ['en', 'xx'], modelIds: [] },
			dictionaryFingerprint: snapshot.fingerprint,
			overlaySource: 'rule',
		});
		expect(engineAdapter.translate).not.toHaveBeenCalled();
		expect(modelManager.checkModel).not.toHaveBeenCalled();
	});

	it('lets a pair-specific custom rule override a global kept word', async () => {
		const override = createTestRule('u-keep', 'Glyphlet', 'Глифлет', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		const snapshot = composeSnapshot({
			builtins: [],
			userRules: [override],
			keepWords: [{ id: 'keep-1', word: 'Glyphlet', normalizedWord: 'glyphlet', enabled: true }],
			revision: 2,
		});
		const { service, engineAdapter } = createHarness({
			overlay: { snapshot: async () => snapshot, mapper: SENTENCE_SPANS_MAPPER },
		});

		const result = await service.start(startPayload({ text: 'Glyphlet' }), {
			requestId: 'req-override',
		});

		expect(result.translatedText).toBe('Глифлет');
		expect(engineAdapter.translate).not.toHaveBeenCalled();
	});

	it('preserves the marker structure when a global word with a custom override is html-wrapped', async () => {
		const override = createTestRule('u-keep', 'Glyphlet', 'Глифлет', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		const snapshot = composeSnapshot({
			builtins: [],
			userRules: [override],
			keepWords: [{ id: 'keep-1', word: 'Glyphlet', normalizedWord: 'glyphlet', enabled: true }],
			revision: 2,
		});
		const { service, engineAdapter } = createHarness({
			overlay: { snapshot: async () => snapshot, mapper: SENTENCE_SPANS_MAPPER },
		});
		const html = '<a data-glyphlet-ref="1">Glyphlet</a>';

		const result = await service.start(startPayload({ text: html, format: 'html' }), {
			requestId: 'req-keep-html',
		});

		expect(result.translatedText).toBe('<a data-glyphlet-ref="1">Глифлет</a>');
		expect(engineAdapter.translate).not.toHaveBeenCalled();
	});

	it('does not apply a global kept word inside a longer segment', async () => {
		const snapshot = composeSnapshot({
			builtins: [],
			userRules: [],
			keepWords: [{ id: 'keep-1', word: 'Glyphlet', normalizedWord: 'glyphlet', enabled: true }],
			revision: 1,
		});
		const { service, engineAdapter } = createHarness({
			overlay: { snapshot: async () => snapshot, mapper: SENTENCE_SPANS_MAPPER },
		});

		await service.start(startPayload({ text: 'Translate Glyphlet now.' }), {
			requestId: 'req-partial',
		});

		expect(engineAdapter.translate).toHaveBeenCalledOnce();
	});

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

	it('accepts an html result that keeps the marker structure', async () => {
		const source = 'Read <a data-glyphlet-ref="1">this</a> page.';
		const { service } = createHarness({
			engine: {
				onTranslate: async () => ({
					segments: [
						{ index: 0, text: 'Lea <a data-glyphlet-ref="1">esta</a> página.', sentences: [] },
					],
				}),
			},
		});

		const result = await service.start(startPayload({ format: 'html', text: source }), {
			requestId: 'req-1',
		});

		expect(result.translatedText).toBe('Lea <a data-glyphlet-ref="1">esta</a> página.');
	});

	it('fails closed when the engine drops an html marker', async () => {
		const source = 'Read <a data-glyphlet-ref="1">this</a> page.';
		const { service } = createHarness({
			engine: {
				onTranslate: async () => ({
					segments: [{ index: 0, text: 'Lea esta página.', sentences: [] }],
				}),
			},
		});

		await expect(
			service.start(startPayload({ format: 'html', text: source }), { requestId: 'req-1' }),
		).rejects.toMatchObject({
			code: 'TRANSLATION_FAILED',
			details: { reason: 'html-structure' },
		});
	});

	it('checks the second pivot leg against the first leg output', async () => {
		const calls: string[] = [];
		const source = 'Read <a data-glyphlet-ref="1">this</a> page.';
		const { service, engineAdapter } = createHarness({
			catalogModels: [createTestModelRaw({ id: 'en-fr' }), createTestModelRaw({ id: 'fr-es' })],
			engine: {
				onTranslate: async (payload) => {
					calls.push(payload.segments[0]!);

					return {
						segments: [
							{
								index: 0,
								text:
									payload.segments[0] === source
										? 'Lire <a data-glyphlet-ref="1">ceci</a> page.'
										: 'Leer esta página.',
								sentences: [],
							},
						],
					};
				},
			},
		});

		await expect(
			service.start(startPayload({ format: 'html', text: source }), { requestId: 'req-1' }),
		).rejects.toMatchObject({
			code: 'TRANSLATION_FAILED',
			details: { reason: 'html-structure' },
		});
		expect(calls).toEqual([
			'Read <a data-glyphlet-ref="1">this</a> page.',
			'Lire <a data-glyphlet-ref="1">ceci</a> page.',
		]);
		expect(engineAdapter.translate).toHaveBeenCalledTimes(2);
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

	it('reads the global dictionary before identity and unsupported route checks', async () => {
		const snapshot = vi.fn(async () => EMPTY_SNAPSHOT);
		const { service } = createHarness({ overlay: { snapshot, mapper: SENTENCE_SPANS_MAPPER } });

		await service.start(startPayload({ targetLanguage: 'en' }), { requestId: 'req-1' });
		await expect(
			service.start(startPayload({ sourceLanguage: 'xx', targetLanguage: 'yy' }), {
				requestId: 'req-2',
			}),
		).rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });

		expect(snapshot).toHaveBeenCalledOnce();
	});
});
