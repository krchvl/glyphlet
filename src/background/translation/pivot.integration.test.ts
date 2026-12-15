import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createInProcessEngineHostAdapter } from '@/background/engine/in-process-engine-host-adapter';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import type { ModelManager } from '@/background/models/model-manager';
import { createModelUsageCoordinator } from '@/background/models/model-usage-coordinator';
import { createEngineHost } from '@/engine/host/engine-host';
import { BergamotWorkerController } from '@/engine/worker/engine-worker';
import type { EngineRuntimeDeps } from '@/engine/worker/engine-runtime';
import { createModelCatalog } from '@/models/catalog';
import type { ModelCatalogApi } from '@/models/catalog';
import { createTestCatalogRaw, createTestModelRaw } from '@/models/testing';
import { composeSnapshot } from '@/overlay/snapshot';
import { SENTENCE_SPANS_MAPPER } from '@/overlay/mappers/sentence-spans';
import { createTestRule } from '@/overlay/testing';
import type { OverlayRule } from '@/overlay/types';
import type { WorkerOutboundMessage } from '@/engine/protocol';
import type { TranslationStartPayload } from '@/shared/messaging/messages';
import type { ModelStatus } from '@/shared/messaging';
import { createTranslationService } from './translation-service';
import type { OverlayProvider } from './overlay-provider';

const ARTIFACT_PATHS = {
	glue: 'public/engine/bergamot-translator.js',
	wasm: 'public/engine/bergamot-translator.wasm',
};

const MODEL_FILES = {
	'uk-en': {
		model: '.cache/bergamot-test-models/uk-en/model.uken.intgemm.alphas.bin',
		lex: '.cache/bergamot-test-models/uk-en/lex.50.50.uken.s2t.bin',
		vocab: '.cache/bergamot-test-models/uk-en/vocab.uken.spm',
	},
	'en-es': {
		model: '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin',
		lex: '.cache/bergamot-test-models/en-es/lex.50.50.enes.s2t.bin',
		vocab: '.cache/bergamot-test-models/en-es/vocab.enes.spm',
	},
};

const artifactsAvailable =
	Object.values(ARTIFACT_PATHS).every((path) => existsSync(join(process.cwd(), path))) &&
	Object.values(MODEL_FILES).every((files) =>
		Object.values(files).every((path) => existsSync(join(process.cwd(), path))),
	);

const REPORT_PATH = 'docs/benchmarks/pivot-segments.json';

type EngineCallCounts = {
	initialize: number;
	loadModel: number;
	unloadModel: number;
	translate: number;
	getStatus: number;
};

let currentRules: OverlayRule[] = [];
let snapshotCalls = 0;

const engineCalls: EngineCallCounts = {
	initialize: 0,
	loadModel: 0,
	unloadModel: 0,
	translate: 0,
	getStatus: 0,
};

let warmSegmentExchanges: EngineCallCounts = {
	initialize: 0,
	loadModel: 0,
	unloadModel: 0,
	translate: 0,
	getStatus: 0,
};

// Counts the exchanges the service makes with the engine, so a regression that puts an
// initialize or a model load back into the per-segment path shows up in the report.
function countEngineCalls(adapter: EngineHostAdapter): void {
	const initialize = adapter.initialize.bind(adapter);
	const loadModel = adapter.loadModel.bind(adapter);
	const unloadModel = adapter.unloadModel.bind(adapter);
	const translate = adapter.translate.bind(adapter);
	const getStatus = adapter.getStatus.bind(adapter);

	adapter.initialize = async () => {
		engineCalls.initialize += 1;

		return initialize();
	};

	adapter.loadModel = async (payload) => {
		engineCalls.loadModel += 1;

		return loadModel(payload);
	};

	adapter.unloadModel = async (payload) => {
		engineCalls.unloadModel += 1;

		return unloadModel(payload);
	};

	adapter.translate = async (payload, options) => {
		engineCalls.translate += 1;

		return translate(payload, options);
	};

	adapter.getStatus = async () => {
		engineCalls.getStatus += 1;

		return getStatus();
	};
}

const overlay: OverlayProvider = {
	snapshot: async () => {
		snapshotCalls += 1;

		return composeSnapshot({ builtins: currentRules, userRules: [], revision: 1 });
	},
	mapper: SENTENCE_SPANS_MAPPER,
};

function createFakeModelManager(): ModelManager {
	return {
		download: async () => ({ operationId: 'op-1', status: 'accepted' }),
		cancelDownload: async () => ({ cancelled: false }),
		deleteModel: async (modelId: string) => ({ modelId, deleted: true }),
		checkModel: async (modelId: string) => ({
			modelId,
			available: true,
			status: 'installed' as ModelStatus,
		}),
		invalidateCheck: () => {},
		getOperationStatus: async () => ({
			operationId: 'op-1',
			modelId: 'uk-en',
			status: 'completed' as const,
			downloadedBytes: 1,
		}),
		destroy: async () => {},
	};
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	) as ArrayBuffer;
}

async function readModelFiles(modelId: string) {
	const files = MODEL_FILES[modelId as keyof typeof MODEL_FILES];

	if (!files) {
		throw new Error(`No test files for "${modelId}".`);
	}

	const [model, lex, vocab] = await Promise.all([
		readFile(join(process.cwd(), files.model)),
		readFile(join(process.cwd(), files.lex)),
		readFile(join(process.cwd(), files.vocab)),
	]);

	return [
		{ role: 'model' as const, data: toArrayBuffer(model) },
		{ role: 'lex' as const, data: toArrayBuffer(lex) },
		{ role: 'vocab' as const, data: toArrayBuffer(vocab) },
	];
}

function createFakeWorker(runtimeDeps: Partial<EngineRuntimeDeps>): Worker {
	const pending: Array<{ onmessage: ((event: MessageEvent) => void) | null }> = [];

	const controller = new BergamotWorkerController(
		{
			postMessage: (message: WorkerOutboundMessage) => {
				const listener = pending[0]?.onmessage;

				queueMicrotask(() => listener?.({ data: message } as MessageEvent));
			},
		},
		runtimeDeps,
	);

	const worker = {
		onmessage: null as ((event: MessageEvent) => void) | null,
		onerror: null as ((event: ErrorEvent) => void) | null,
		onmessageerror: null as ((event: MessageEvent) => void) | null,
		addEventListener: () => {},
		removeEventListener: () => {},
		postMessage: (message: unknown) => {
			controller.handleMessage(message as Parameters<typeof controller.handleMessage>[0]);
		},
		terminate: () => {},
	};

	pending.push(worker);

	return worker as unknown as Worker;
}

function startPayload(overrides: Partial<TranslationStartPayload> = {}): TranslationStartPayload {
	return {
		sourceLanguage: 'uk',
		targetLanguage: 'es',
		segmentId: 'segment-1',
		format: 'text',
		generation: 0,
		text: 'Привіт, світ!',
		...overrides,
	};
}

describe.skipIf(!artifactsAvailable)('pivot translation against the pinned engine', () => {
	let service: ReturnType<typeof createTranslationService>;
	let adapter: EngineHostAdapter;
	let catalog: ModelCatalogApi;
	let memoryBaseline = 0;
	let memoryLoaded = 0;
	let memoryFinished = 0;
	const measurements: Record<string, unknown> = {};

	beforeAll(async () => {
		const [glueSource, wasmBinary] = await Promise.all([
			readFile(join(process.cwd(), ARTIFACT_PATHS.glue), 'utf8'),
			readFile(join(process.cwd(), ARTIFACT_PATHS.wasm)),
		]);

		const runtimeDeps: Partial<EngineRuntimeDeps> = {
			loadGlue: async () => {
				const factory = new Function(`${glueSource}\n;return loadBergamot;`)();

				return (config) => factory(config);
			},
			fetchWasmBinary: async () => toArrayBuffer(wasmBinary),
			getArtifactBaseUrl: () => '',
			webAssembly: globalThis.WebAssembly,
		};

		const catalogResult = createModelCatalog(
			createTestCatalogRaw({
				models: [
					createTestModelRaw({ id: 'uk-en', sourceLanguage: 'uk', targetLanguage: 'en' }),
					createTestModelRaw({ id: 'en-es', sourceLanguage: 'en', targetLanguage: 'es' }),
				],
			}),
		);

		if (!catalogResult.success) {
			throw new Error('The integration catalog failed validation.');
		}

		catalog = catalogResult.data;

		adapter = createInProcessEngineHostAdapter({
			createEngineHost: () =>
				createEngineHost({
					workerFactory: () => createFakeWorker(runtimeDeps),
					readModelFiles: async (payload) => readModelFiles(payload.modelId),
				}),
		});

		countEngineCalls(adapter);

		service = createTranslationService({
			catalog: catalogResult.data,
			modelManager: createFakeModelManager(),
			engineAdapter: adapter,
			usageCoordinator: createModelUsageCoordinator(),
			overlay,
		});

		memoryBaseline = process.memoryUsage().rss;
	}, 180_000);

	afterAll(async () => {
		memoryFinished = process.memoryUsage().rss;
		measurements['rss'] = {
			baseline: memoryBaseline,
			afterLoads: memoryLoaded,
			afterTranslations: memoryFinished,
		};
		measurements['snapshotCalls'] = snapshotCalls;
		measurements['warmSegmentExchanges'] = warmSegmentExchanges;

		await adapter?.destroy();
		await writeFile(
			join(process.cwd(), REPORT_PATH),
			`${JSON.stringify(measurements, null, '\t')}\n`,
		);
	}, 180_000);

	it('applies a leg dictionary to the intermediate before the second leg', async () => {
		currentRules = [
			createTestRule('leg-1', 'Привіт, світ!', 'Hello, world!', {
				sourceLanguage: 'uk',
				targetLanguage: 'en',
			}),
			createTestRule('leg-2', 'Hello, world!', 'Buenas, mundo!', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
			}),
		];

		const translateModelIds: string[][] = [];
		const translateInputs: string[] = [];
		const adapterTranslate = adapter.translate;

		adapter.translate = async (payload, options) => {
			translateModelIds.push([...payload.modelIds]);
			translateInputs.push(payload.segments[0] ?? '');

			return adapterTranslate(payload, options);
		};

		const result = await service.start(startPayload(), { requestId: 'req-legs' });

		adapter.translate = adapterTranslate;

		expect(translateModelIds).toEqual([['uk-en'], ['en-es']]);
		expect(translateInputs).toEqual(['Привіт, світ!', 'Hello, world!']);
		expect(result.translatedText).toBe('Buenas, mundo!');
		expect(result.route).toEqual({
			languages: ['uk', 'en', 'es'],
			modelIds: ['uk-en', 'en-es'],
		});
		expect(result.overlaySource).toBe('engine+overlay');
		expect(snapshotCalls).toBeGreaterThan(0);

		memoryLoaded = process.memoryUsage().rss;
	}, 120_000);

	it('applies the overall pair dictionary only through proven one-to-one ranges', async () => {
		currentRules = [
			createTestRule('overall', 'Це тест.', 'Es una prueba.', {
				sourceLanguage: 'uk',
				targetLanguage: 'es',
			}),
		];

		const result = await service.start(startPayload({ text: 'Привіт, світ! Це тест.' }), {
			requestId: 'req-overall',
		});

		expect(result.translatedText.endsWith('Es una prueba.')).toBe(true);
		expect(result.translatedText).not.toContain('Це тест.');
		expect(result.overlayAppliedCount).toBe(1);
	}, 120_000);

	it('keeps every html marker exactly once through both legs', async () => {
		currentRules = [];

		const result = await service.start(
			startPayload({
				format: 'html',
				text: 'Читайте <a data-glyphlet-ref="1">цю важливу</a> сторінку.',
			}),
			{ requestId: 'req-html' },
		);

		expect(result.translatedText.match(/<a data-glyphlet-ref="1">/g)).toHaveLength(1);
		expect(result.translatedText.match(/<\/a>/g)).toHaveLength(1);
		expect(result.translatedText).not.toBe(
			'Читайте <a data-glyphlet-ref="1">цю важливу</a> сторінку.',
		);
	}, 120_000);

	it('does not start the second leg after cancellation between legs', async () => {
		currentRules = [];
		let calls = 0;
		let cancelled = false;
		const adapterTranslate = adapter.translate;

		adapter.translate = async (payload, options) => {
			const result = await adapterTranslate(payload, options);
			calls += 1;

			if (!cancelled) {
				cancelled = true;

				await service.cancel({ targetRequestId: 'req-cancel-leg' });
			}

			return result;
		};

		const error = await service
			.start(startPayload(), { requestId: 'req-cancel-leg' })
			.catch((caught: unknown) => caught);

		adapter.translate = adapterTranslate;

		expect(calls).toBe(1);
		expect((error as { code?: string }).code).toBe('REQUEST_CANCELLED');
	}, 120_000);

	it('does not start the first leg after cancellation during preload', async () => {
		currentRules = [];
		let translated = 0;
		let cancelled = false;
		const adapterLoadModel = adapter.loadModel;
		const adapterTranslate = adapter.translate;

		// A service without warmed model tracking still performs the preload the
		// cancellation has to interrupt.
		const coldService = createTranslationService({
			catalog,
			modelManager: createFakeModelManager(),
			engineAdapter: adapter,
			usageCoordinator: createModelUsageCoordinator(),
			overlay,
		});

		adapter.loadModel = async (payload) => {
			if (!cancelled) {
				cancelled = true;

				await coldService.cancel({ targetRequestId: 'req-cancel-load' });
			}

			return adapterLoadModel(payload);
		};
		adapter.translate = async (payload, options) => {
			translated += 1;

			return adapterTranslate(payload, options);
		};

		const error = await coldService
			.start(startPayload(), { requestId: 'req-cancel-load' })
			.catch((caught: unknown) => caught);

		adapter.loadModel = adapterLoadModel;
		adapter.translate = adapterTranslate;

		expect(translated).toBe(0);
		expect((error as { code?: string }).code).toBe('REQUEST_CANCELLED');
	}, 180_000);

	it('answers a warm pivot segment with two engine exchanges', async () => {
		currentRules = [];

		const before = { ...engineCalls };

		await service.start(startPayload({ text: 'Привіт, світ! Це тест.' }), {
			requestId: 'req-warm-segment',
		});

		const exchanges = {
			initialize: engineCalls.initialize - before.initialize,
			loadModel: engineCalls.loadModel - before.loadModel,
			unloadModel: engineCalls.unloadModel - before.unloadModel,
			translate: engineCalls.translate - before.translate,
			getStatus: engineCalls.getStatus - before.getStatus,
		};

		warmSegmentExchanges = exchanges;

		expect(exchanges.translate).toBe(2);
		expect(exchanges.initialize).toBe(0);
		expect(exchanges.loadModel).toBe(0);
		expect(exchanges.unloadModel).toBe(0);
		expect(exchanges.getStatus).toBe(0);
	}, 120_000);
});
