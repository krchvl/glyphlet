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

// Pins the multi-marker behavior of the pinned runtime that the segmenter's
// marker budget and the renderer's validation rely on (bergamot.md §6.5).
const PIN_MODELS = {
	'en-es': {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		files: {
			model: '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin',
			vocab: '.cache/bergamot-test-models/en-es/vocab.enes.spm',
			lex: '.cache/bergamot-test-models/en-es/lex.50.50.enes.s2t.bin',
		},
	},
	'en-ru-base': {
		sourceLanguage: 'en',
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
	Object.values(PIN_MODELS).every((model) =>
		Object.values(model.files).every((path) => existsSync(join(process.cwd(), path))),
	);

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	) as ArrayBuffer;
}

async function translateSegments(
	inputs: readonly string[],
	model: (typeof PIN_MODELS)['en-es'],
): Promise<string[]> {
	const repoRoot = process.cwd();
	const [glueSource, wasmBinary, modelBuffer, vocabBuffer, lexBuffer] = await Promise.all([
		readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
		readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
		readFile(join(repoRoot, model.files.model)),
		readFile(join(repoRoot, model.files.vocab)),
		readFile(join(repoRoot, model.files.lex)),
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

	const messages: WorkerOutboundMessage[] = [];
	const controller = new BergamotWorkerController(
		{ postMessage: (message) => messages.push(message) },
		runtimeDeps,
	);

	const waitForResponse = async (requestId: string) => {
		for (let attempt = 0; attempt < 600; attempt += 1) {
			const response = messages.find(
				(message): message is Extract<WorkerOutboundMessage, { type: 'response' }> =>
					message.type === 'response' && message.requestId === requestId,
			);

			if (response) {
				return response;
			}
			await new Promise((resolve) => setTimeout(resolve, 100));
		}

		throw new Error(`Timed out waiting for a response to "${requestId}".`);
	};

	controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
	const initResponse = await waitForResponse('init-1');
	expect(initResponse.result).toMatchObject({ success: true, data: { status: 'ready' } });

	controller.handleMessage({
		type: 'loadModel',
		requestId: 'load-1',
		payload: {
			modelId: 'pin-model',
			sourceLanguage: model.sourceLanguage,
			targetLanguage: model.targetLanguage,
			files: [
				{ role: 'model', data: toArrayBuffer(modelBuffer), alignment: 256 },
				{ role: 'lex', data: toArrayBuffer(lexBuffer), alignment: 64 },
				{ role: 'vocab', data: toArrayBuffer(vocabBuffer), alignment: 64 },
			],
		},
	});
	const loadResponse = await waitForResponse('load-1');
	expect(loadResponse.result).toMatchObject({ success: true });

	controller.handleMessage({
		type: 'translate',
		requestId: 't-1',
		payload: { modelIds: ['pin-model'], segments: [...inputs], options: { html: true } },
	});
	const translateResponse = await waitForResponse('t-1');
	if (!translateResponse.result.success) {
		throw new Error(translateResponse.result.error.message);
	}

	const data = translateResponse.result.data as WorkerTranslateResult;
	return data.segments.map((segment) => segment.text);
}

describe.skipIf(!artifactsAvailable)('Bergamot multi-marker behavior (bergamot.md §6.5)', () => {
	it('preserves two sibling markers inside one short sentence (en-es)', async () => {
		const outputs = await translateSegments(
			['<a data-glyphlet-ref="1">W3C</a> and/or <a data-glyphlet-ref="2">WHATWG</a>.'],
			PIN_MODELS['en-es'],
		);

		expect(outputs[0]?.match(/data-glyphlet-ref="1"/g) ?? []).toHaveLength(1);
		expect(outputs[0]?.match(/data-glyphlet-ref="2"/g) ?? []).toHaveLength(1);
	}, 120_000);

	it('duplicates markers across sibling anchors in one sentence (en-ru)', async () => {
		const outputs = await translateSegments(
			[
				'<a data-glyphlet-ref="1">Update to Go 1.27 (</a><a data-glyphlet-ref="2">#63902</a><a data-glyphlet-ref="3">)</a>',
			],
			PIN_MODELS['en-ru-base'],
		);

		// The pinned runtime repeats the first marker when realignment breaks the
		// marker/sentence correspondence. The segmenter must never send segments
		// like this one; the validation rejects the output as unchanged-segment.
		const occurrences = outputs[0]?.match(/data-glyphlet-ref="1"/g) ?? [];
		expect(occurrences.length).toBeGreaterThan(1);
	}, 120_000);

	it('empties a marker while moving its text outside it (en-ru)', async () => {
		const outputs = await translateSegments(
			[
				'<b data-glyphlet-ref="1">TypeScript</b> (<b data-glyphlet-ref="2">TS</b>) is a <a data-glyphlet-ref="3">high-level</a> language.',
			],
			PIN_MODELS['en-ru-base'],
		);

		// The second marker survives with empty content while its text escapes the
		// element: validation must treat an empty marker as an invalid output.
		const emptyMarker = /<b data-glyphlet-ref="2"><\/b>/.test(outputs[0] ?? '');
		expect(emptyMarker).toBe(true);
	}, 120_000);
});
