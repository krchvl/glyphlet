import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BergamotWorkerController } from './engine-worker';
import type { EngineRuntimeDeps } from './engine-runtime';
import type { WorkerOutboundMessage, WorkerTranslateResult } from '@/engine/protocol';

const ARTIFACT_PATHS = {
	glue: 'public/engine/bergamot-translator.js',
	wasm: 'public/engine/bergamot-translator.wasm',
};

// Each pinned fixture covers one compatibility profile of the catalog (publication
// version × weight format × file structure × architecture), executed against the real
// pinned runtime. These executions are the verification basis for the catalog's
// ENGINE_COMPATIBILITY descriptor.
const TEST_MODELS = {
	'en-es': {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		files: {
			model: '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin',
			vocab: '.cache/bergamot-test-models/en-es/vocab.enes.spm',
			lex: '.cache/bergamot-test-models/en-es/lex.50.50.enes.s2t.bin',
		},
	},
	'uk-en': {
		sourceLanguage: 'uk',
		sourceText: 'Привіт, світ!',
		targetLanguage: 'en',
		files: {
			model: '.cache/bergamot-test-models/uk-en/model.uken.intgemm.alphas.bin',
			vocab: '.cache/bergamot-test-models/uk-en/vocab.uken.spm',
			lex: '.cache/bergamot-test-models/uk-en/lex.50.50.uken.s2t.bin',
		},
	},
	'en-zh-hans': {
		sourceLanguage: 'en',
		sourceText: 'Hello, world!',
		targetLanguage: 'zh-hans',
		files: {
			model: '.cache/bergamot-test-models/en-zh-hans/model.enzh.intgemm.alphas.bin',
			lex: '.cache/bergamot-test-models/en-zh-hans/lex.50.50.enzh.s2t.bin',
			srcvocab: '.cache/bergamot-test-models/en-zh-hans/srcvocab.enzh.spm',
			trgvocab: '.cache/bergamot-test-models/en-zh-hans/trgvocab.enzh.spm',
		},
	},
	'en-gl-3.1': {
		sourceLanguage: 'en',
		sourceText: 'Hello, world!',
		targetLanguage: 'gl',
		files: {
			model: '.cache/bergamot-test-models/en-gl-3.1/model.engl.intgemm.alphas.bin',
			vocab: '.cache/bergamot-test-models/en-gl-3.1/vocab.engl.spm',
			lex: '.cache/bergamot-test-models/en-gl-3.1/lex.50.50.engl.s2t.bin',
		},
	},
	'en-ru-base': {
		sourceLanguage: 'en',
		sourceText: 'Hello, world!',
		targetLanguage: 'ru',
		files: {
			model: '.cache/bergamot-test-models/en-ru-base/model.enru.intgemm.alphas.bin',
			vocab: '.cache/bergamot-test-models/en-ru-base/vocab.enru.spm',
			lex: '.cache/bergamot-test-models/en-ru-base/lex.50.50.enru.s2t.bin',
		},
	},
};

const artifactsAvailable =
	Object.values(ARTIFACT_PATHS).every((path) => existsSync(join(process.cwd(), path))) &&
	Object.values(TEST_MODELS).every((model) =>
		Object.values(model.files).every((path) => existsSync(join(process.cwd(), path))),
	);

const enEsArtifactsAvailable =
	Object.values(ARTIFACT_PATHS).every((path) => existsSync(join(process.cwd(), path))) &&
	Object.values(TEST_MODELS['en-es'].files).every((path) => existsSync(join(process.cwd(), path)));

function flushAsync() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitForResponse(
	messages: WorkerOutboundMessage[],
	requestId: string,
	timeoutMs = 60_000,
): Promise<Extract<WorkerOutboundMessage, { type: 'response' }>> {
	const startedAt = Date.now();
	while (Date.now() - startedAt < timeoutMs) {
		const message = messages.find(
			(candidate) => candidate.type === 'response' && candidate.requestId === requestId,
		);
		if (message?.type === 'response') {
			return message;
		}

		await flushAsync();
	}

	throw new Error(`Timed out waiting for a response to "${requestId}".`);
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	) as ArrayBuffer;
}

function createController(
	glueSource: string,
	wasmBinary: ArrayBuffer,
	messages: WorkerOutboundMessage[],
): BergamotWorkerController {
	// Test-scope evaluation of the pinned, hash-verified glue file; the production
	// worker loads it through importScripts instead.
	const runtimeDeps: Partial<EngineRuntimeDeps> = {
		loadGlue: async () => {
			const factory = new Function(`${glueSource}\n;return loadBergamot;`)();
			return (config) => factory(config);
		},
		fetchWasmBinary: async () => wasmBinary,
		getArtifactBaseUrl: () => '',
		webAssembly: globalThis.WebAssembly,
	};

	return new BergamotWorkerController(
		{ postMessage: (message) => messages.push(message) },
		runtimeDeps,
	);
}

describe.skipIf(!enEsArtifactsAvailable)('Bergamot reference marker preservation (en-es)', () => {
	it('preserves the generated reference marker through HTML translation', async () => {
		const repoRoot = process.cwd();
		const [glueSource, wasmBinary, modelBuffer, vocabBuffer, lexBuffer] = await Promise.all([
			readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
			readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.model)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.vocab)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.lex)),
		]);

		const messages: WorkerOutboundMessage[] = [];
		const controller = createController(glueSource, toArrayBuffer(wasmBinary), messages);

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		const initResponse = await waitForResponse(messages, 'init-1');
		expect(initResponse.result).toMatchObject({ success: true, data: { status: 'ready' } });

		controller.handleMessage({
			type: 'loadModel',
			requestId: 'load-1',
			payload: {
				modelId: 'en-es',
				sourceLanguage: 'en',
				targetLanguage: 'es',
				files: [
					{ role: 'model', data: toArrayBuffer(modelBuffer), alignment: 256 },
					{ role: 'lex', data: toArrayBuffer(lexBuffer), alignment: 64 },
					{ role: 'vocab', data: toArrayBuffer(vocabBuffer), alignment: 64 },
				],
			},
		});
		const loadResponse = await waitForResponse(messages, 'load-1');
		expect(loadResponse.result, JSON.stringify(loadResponse.result)).toMatchObject({
			success: true,
			data: { modelId: 'en-es', reused: false },
		});

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: {
				modelIds: ['en-es'],
				segments: [
					'Read <a data-glyphlet-ref="1">this important</a> page.',
					'Keep <b data-glyphlet-ref="1">bold <i data-glyphlet-ref="2">nested</i> text</b> here.',
				],
				options: { html: true },
			},
		});
		const markerResponse = await waitForResponse(messages, 't-1');
		if (!markerResponse.result.success) {
			throw new Error(markerResponse.result.error.message);
		}

		const markerData = markerResponse.result.data as WorkerTranslateResult;
		const markerText = markerData.segments[0]?.text ?? '';

		const openTags = markerText.match(/<a[^>]*>/g) ?? [];
		expect(openTags).toEqual(['<a data-glyphlet-ref="1">']);
		expect(markerText.match(/<\/a>/g)).toEqual(['</a>']);
		expect(markerText.startsWith('Lea ')).toBe(true);
		expect(markerText).toContain('importante');

		const nestedText = markerData.segments[1]?.text ?? '';
		const nestedOpenTags = nestedText.match(/<(?:b|i)[^>]*>/g) ?? [];
		expect(nestedOpenTags).toEqual(['<b data-glyphlet-ref="1">', '<i data-glyphlet-ref="2">']);
		expect(nestedText.match(/<\/(?:b|i)>/g) ?? []).toEqual(['</i>', '</b>']);
		expect(nestedText.indexOf('<i ')).toBeGreaterThan(nestedText.indexOf('<b '));
		expect(nestedText.indexOf('</i>')).toBeLessThan(nestedText.indexOf('</b>'));
		expect(nestedText).toContain('anidado');
	}, 120_000);
});

describe.skipIf(!enEsArtifactsAvailable)('Bergamot HTML edge cases (en-es)', () => {
	it('preserves markers through discontinuous spans, sentences, empty elements and reordering', async () => {
		const repoRoot = process.cwd();
		const [glueSource, wasmBinary, modelBuffer, vocabBuffer, lexBuffer] = await Promise.all([
			readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
			readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.model)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.vocab)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.lex)),
		]);

		const messages: WorkerOutboundMessage[] = [];
		const controller = createController(glueSource, toArrayBuffer(wasmBinary), messages);

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		const initResponse = await waitForResponse(messages, 'init-1');
		expect(initResponse.result).toMatchObject({ success: true, data: { status: 'ready' } });

		controller.handleMessage({
			type: 'loadModel',
			requestId: 'load-1',
			payload: {
				modelId: 'en-es',
				sourceLanguage: 'en',
				targetLanguage: 'es',
				files: [
					{ role: 'model', data: toArrayBuffer(modelBuffer), alignment: 256 },
					{ role: 'lex', data: toArrayBuffer(lexBuffer), alignment: 64 },
					{ role: 'vocab', data: toArrayBuffer(vocabBuffer), alignment: 64 },
				],
			},
		});
		const loadResponse = await waitForResponse(messages, 'load-1');
		expect(loadResponse.result).toMatchObject({ success: true });

		async function translateHtml(requestId: string, segment: string): Promise<string> {
			controller.handleMessage({
				type: 'translate',
				requestId,
				payload: {
					modelIds: ['en-es'],
					segments: [segment],
					options: { html: true },
				},
			});

			const response = await waitForResponse(messages, requestId);

			if (!response.result.success) {
				throw new Error((response.result as { error: { message: string } }).error.message);
			}

			return (response.result.data as WorkerTranslateResult).segments[0]?.text ?? '';
		}

		// A source element whose translation the model may reword across the
		// sentence: the marker must survive exactly once around the phrase.
		const discontinuous = await translateHtml(
			't-discontinuous',
			'This is <b data-glyphlet-ref="1">very</b> important information for you.',
		);
		expect(discontinuous.match(/<b data-glyphlet-ref="1">/g)).toEqual([
			'<b data-glyphlet-ref="1">',
		]);
		expect(discontinuous.match(/<\/b>/g)).toEqual(['</b>']);

		// Inline markup spanning a sentence boundary.
		const multiSentence = await translateHtml(
			't-multi-sentence',
			'<b data-glyphlet-ref="1">First sentence.</b> Second sentence follows here.',
		);
		expect(multiSentence.match(/<b data-glyphlet-ref="1">/g)).toEqual([
			'<b data-glyphlet-ref="1">',
		]);
		expect(multiSentence.match(/<\/b>/g)).toEqual(['</b>']);
		expect(multiSentence.startsWith('<b data-glyphlet-ref="1">')).toBe(true);

		// An empty inline element keeps its marker pairing.
		const emptyElement = await translateHtml(
			't-empty',
			'Keep this <em data-glyphlet-ref="1"></em> marker intact.',
		);
		expect(emptyElement.match(/<em data-glyphlet-ref="1"><\/em>/g)).toEqual([
			'<em data-glyphlet-ref="1"></em>',
		]);

		// Multiple independent markers keep their one-to-one association.
		const reordered = await translateHtml(
			't-reordering',
			'<a data-glyphlet-ref="1">Click here</a> to read <a data-glyphlet-ref="2">the whole story</a>.',
		);
		expect(reordered.match(/<a data-glyphlet-ref="1">/g)).toEqual(['<a data-glyphlet-ref="1">']);
		expect(reordered.match(/<a data-glyphlet-ref="2">/g)).toEqual(['<a data-glyphlet-ref="2">']);
		expect(reordered.match(/<\/a>/g)).toEqual(['</a>', '</a>']);

		// page-translation.md §5.3: the pipeline never sends malformed markup.
		// The pinned build reacts fatally: the native translation aborts and
		// the worker reports the disposed state for any later request, so the
		// controller treats this as a request-level failure (bergamot.md §6.5).
		controller.handleMessage({
			type: 'translate',
			requestId: 't-malformed',
			payload: {
				modelIds: ['en-es'],
				segments: ['Broken <b data-glyphlet-ref="1">unclosed markup here.'],
				options: { html: true },
			},
		});
		const malformedResponse = await waitForResponse(messages, 't-malformed');

		expect(malformedResponse.result.success).toBe(false);

		controller.handleMessage({
			type: 'translate',
			requestId: 't-after-abort',
			payload: {
				modelIds: ['en-es'],
				segments: ['Plain recovery probe.'],
				options: { html: true },
			},
		});
		const afterAbortResponse = await waitForResponse(messages, 't-after-abort');

		expect(afterAbortResponse.result.success).toBe(false);
	}, 120_000);
});

describe.skipIf(!artifactsAvailable)('Bergamot engine runtime integration', () => {
	it('initializes the pinned build, loads the en-es model and translates real text', async () => {
		const repoRoot = process.cwd();
		const [glueSource, wasmBinary, modelBuffer, vocabBuffer, lexBuffer] = await Promise.all([
			readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
			readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.model)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.vocab)),
			readFile(join(repoRoot, TEST_MODELS['en-es'].files.lex)),
		]);

		const messages: WorkerOutboundMessage[] = [];
		const controller = createController(glueSource, toArrayBuffer(wasmBinary), messages);

		controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
		const initResponse = await waitForResponse(messages, 'init-1');
		expect(initResponse.result).toMatchObject({ success: true, data: { status: 'ready' } });

		controller.handleMessage({
			type: 'loadModel',
			requestId: 'load-1',
			payload: {
				modelId: 'en-es',
				sourceLanguage: 'en',
				targetLanguage: 'es',
				files: [
					{ role: 'model', data: toArrayBuffer(modelBuffer), alignment: 256 },
					{ role: 'lex', data: toArrayBuffer(lexBuffer), alignment: 64 },
					{ role: 'vocab', data: toArrayBuffer(vocabBuffer), alignment: 64 },
				],
			},
		});
		const loadResponse = await waitForResponse(messages, 'load-1');
		expect(loadResponse.result, JSON.stringify(loadResponse.result)).toMatchObject({
			success: true,
			data: { modelId: 'en-es', reused: false },
		});

		controller.handleMessage({
			type: 'translate',
			requestId: 't-1',
			payload: {
				modelIds: ['en-es'],
				segments: ['Hello, world!', 'This is a test of the translation engine.'],
			},
		});
		const translateResponse = await waitForResponse(messages, 't-1');
		expect(translateResponse.result).toMatchObject({
			success: true,
			data: {
				segments: [
					{ index: 0, text: '¡Hola, mundo!' },
					{ index: 1, text: 'Esta es una prueba del motor de traducción.' },
				],
			},
		});

		controller.handleMessage({
			type: 'translate',
			requestId: 't-2',
			payload: {
				modelIds: ['en-es'],
				segments: ['This is a <b>bold</b> test.'],
				options: { html: true, alignment: true },
			},
		});
		const htmlResponse = await waitForResponse(messages, 't-2');
		if (!htmlResponse.result.success) {
			throw new Error(htmlResponse.result.error.message);
		}

		const translateData = htmlResponse.result.data as WorkerTranslateResult;
		const htmlText = translateData.segments[0]?.text ?? '';
		expect(htmlText).toContain('<b>');
		expect(htmlText).toContain('audaz');

		controller.handleMessage({
			type: 'dispose',
			requestId: 'd-1',
			payload: { reason: 'shutdown' },
		});
		const disposeResponse = await waitForResponse(messages, 'd-1');
		expect(disposeResponse.result).toMatchObject({ success: true, data: { disposed: true } });

		controller.handleMessage(makeLoadModelAfterDispose());
		const rejectedResponse = await waitForResponse(messages, 'load-after-dispose');
		expect(rejectedResponse.result).toMatchObject({
			success: false,
			error: { code: 'ENGINE_NOT_READY' },
		});
	}, 120_000);

	it.each(['uk-en', 'en-zh-hans', 'en-gl-3.1', 'en-ru-base'] as const)(
		'executes the %s compatibility profile against the pinned runtime',
		async (modelId) => {
			const fixture = TEST_MODELS[modelId];
			const repoRoot = process.cwd();
			const [glueSource, wasmBinary, ...fileBuffers] = await Promise.all([
				readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
				readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
				...Object.values(fixture.files).map((path) => readFile(join(repoRoot, path))),
			]);

			const messages: WorkerOutboundMessage[] = [];
			const controller = createController(glueSource, toArrayBuffer(wasmBinary), messages);

			controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
			const initResponse = await waitForResponse(messages, 'init-1');
			expect(initResponse.result).toMatchObject({ success: true, data: { status: 'ready' } });

			controller.handleMessage({
				type: 'loadModel',
				requestId: 'load-1',
				payload: {
					modelId,
					sourceLanguage: fixture.sourceLanguage,
					targetLanguage: fixture.targetLanguage,
					files: Object.keys(fixture.files).map((role, index) => ({
						role,
						data: toArrayBuffer(fileBuffers[index]!),
						alignment: role === 'model' ? 256 : 64,
					})),
				},
			});
			const loadResponse = await waitForResponse(messages, 'load-1');
			expect(loadResponse.result, JSON.stringify(loadResponse.result)).toMatchObject({
				success: true,
				data: { modelId, reused: false },
			});

			const sourceText = fixture.sourceText;
			controller.handleMessage({
				type: 'translate',
				requestId: 't-1',
				payload: {
					modelIds: [modelId],
					segments: [sourceText],
				},
			});
			const translateResponse = await waitForResponse(messages, 't-1');
			if (!translateResponse.result.success) {
				throw new Error(translateResponse.result.error.message);
			}

			const translateData = translateResponse.result.data as WorkerTranslateResult;
			expect(translateData.segments).toHaveLength(1);

			const translatedText = translateData.segments[0]?.text ?? '';
			expect(translatedText.length).toBeGreaterThan(0);
			expect(translatedText).not.toBe(sourceText);

			controller.handleMessage({
				type: 'dispose',
				requestId: 'd-1',
				payload: { reason: 'shutdown' },
			});
			const disposeResponse = await waitForResponse(messages, 'd-1');
			expect(disposeResponse.result).toMatchObject({ success: true, data: { disposed: true } });
		},
		120_000,
	);
});
function makeLoadModelAfterDispose() {
	return {
		type: 'loadModel' as const,
		requestId: 'load-after-dispose',
		payload: {
			modelId: 'en-es',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			files: [
				{ role: 'model', data: new ArrayBuffer(16), alignment: 256 },
				{ role: 'lex', data: new ArrayBuffer(8), alignment: 64 },
				{ role: 'vocab', data: new ArrayBuffer(4), alignment: 64 },
			],
		},
	};
}
