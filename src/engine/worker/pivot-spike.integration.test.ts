import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EngineRuntime } from './engine-runtime';
import type { EngineRuntimeDeps } from './engine-runtime';
import { ModelRegistry } from './model-registry';
import type { BergamotModule, BergamotResponse, BergamotVectorResponse } from './bergamot-module';

const ARTIFACT_PATHS = {
	glue: 'public/engine/bergamot-translator.js',
	wasm: 'public/engine/bergamot-translator.wasm',
};

const MODELS: Record<
	string,
	{
		sourceLanguage: string;
		targetLanguage: string;
		files: { role: 'model' | 'lex' | 'vocab'; path: string }[];
	}
> = {
	'uk-en': {
		sourceLanguage: 'uk',
		targetLanguage: 'en',
		files: [
			{ role: 'model', path: '.cache/bergamot-test-models/uk-en/model.uken.intgemm.alphas.bin' },
			{ role: 'lex', path: '.cache/bergamot-test-models/uk-en/lex.50.50.uken.s2t.bin' },
			{ role: 'vocab', path: '.cache/bergamot-test-models/uk-en/vocab.uken.spm' },
		],
	},
	'en-es': {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		files: [
			{ role: 'model', path: '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin' },
			{ role: 'lex', path: '.cache/bergamot-test-models/en-es/lex.50.50.enes.s2t.bin' },
			{ role: 'vocab', path: '.cache/bergamot-test-models/en-es/vocab.enes.spm' },
		],
	},
};

const artifactsAvailable =
	Object.values(ARTIFACT_PATHS).every((path) => existsSync(join(process.cwd(), path))) &&
	Object.values(MODELS).every((model) =>
		model.files.every((file) => existsSync(join(process.cwd(), file.path))),
	);

type ModuleMemory = BergamotModule & { HEAP8?: Uint8Array };

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	) as ArrayBuffer;
}

function wasmBytes(module: BergamotModule): number {
	return (module as ModuleMemory).HEAP8?.buffer.byteLength ?? 0;
}

function readResponse(response: BergamotResponse) {
	const sentences = [];
	for (let index = 0; index < response.size(); index++) {
		const source = response.getSourceSentence(index);
		const target = response.getTranslatedSentence(index);
		sentences.push({
			source: { begin: source.begin, end: source.end },
			target: { begin: target.begin, end: target.end },
		});
	}

	return {
		originalText: response.getOriginalText(),
		translatedText: response.getTranslatedText(),
		sentences,
	};
}

function readResponses(responses: BergamotVectorResponse) {
	const records = [];
	for (let index = 0; index < responses.size(); index++) {
		records.push(readResponse(responses.get(index)));
	}

	return records;
}

function median(values: number[]): number {
	const sorted = [...values].sort((left, right) => left - right);
	return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function markerFingerprint(text: string) {
	return {
		openTags: text.match(/<[a-z][^>]*>/g) ?? [],
		closeTags: text.match(/<\/[a-z]+>/g) ?? [],
		refs: (text.match(/data-glyphlet-ref="[^"]*"/g) ?? []).sort(),
	};
}

describe.skipIf(!artifactsAvailable)('pivot execution spike', () => {
	it('compares sequential legs with translateViaPivoting', async () => {
		const repoRoot = process.cwd();
		const [glueSource, wasmBinary] = await Promise.all([
			readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
			readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
		]);

		const deps: Partial<EngineRuntimeDeps> = {
			loadGlue: async () => {
				const factory = new Function(`${glueSource}\n;return loadBergamot;`)();
				return (config) => factory(config);
			},
			fetchWasmBinary: async () => toArrayBuffer(wasmBinary),
			getArtifactBaseUrl: () => '',
			webAssembly: globalThis.WebAssembly,
		};

		const runtime = new EngineRuntime(deps);
		await runtime.initialize();
		const module = runtime.module;
		const registry = new ModelRegistry(module);
		const service = new module.BlockingService({ cacheSize: 0 });

		const baseline = { rss: process.memoryUsage().rss, wasm: wasmBytes(module) };

		for (const [modelId, model] of Object.entries(MODELS)) {
			const buffers = await Promise.all(
				model.files.map((file) => readFile(join(repoRoot, file.path))),
			);
			await registry.load({
				modelId,
				sourceLanguage: model.sourceLanguage,
				targetLanguage: model.targetLanguage,
				files: model.files.map((file, index) => ({
					role: file.role,
					data: toArrayBuffer(buffers[index]!),
					alignment: file.role === 'model' ? 256 : 64,
				})),
			});
		}

		const loaded = { rss: process.memoryUsage().rss, wasm: wasmBytes(module) };

		const sourceText = 'Привіт, світ! Це тест перекладу.';
		const segments = [sourceText, 'Друге речення для перевірки.'];
		const htmlSegments = [
			'Читайте <a data-glyphlet-ref="1">цю важливу</a> сторінку.',
			'Збережіть <b data-glyphlet-ref="1">жирний <i data-glyphlet-ref="2">вкладений</i> текст</b> тут.',
		];

		const first = registry.getTranslationModel('uk-en');
		const second = registry.getTranslationModel('en-es');
		expect(first).toBeDefined();
		expect(second).toBeDefined();

		function translate(modelId: string, values: string[], html: boolean, alignment: boolean) {
			const model = registry.getTranslationModel(modelId)!;
			const messages = new module.VectorString();
			const options = new module.VectorResponseOptions();
			try {
				for (const value of values) {
					messages.push_back(value);
					options.push_back({ qualityScores: false, html, alignment });
				}

				const responses = service.translate(model, messages, options);
				try {
					return readResponses(responses);
				} finally {
					responses.delete();
				}
			} finally {
				messages.delete();
				options.delete();
			}
		}

		function pivot(values: string[], html: boolean, alignment: boolean) {
			const messages = new module.VectorString();
			const options = new module.VectorResponseOptions();
			try {
				for (const value of values) {
					messages.push_back(value);
					options.push_back({ qualityScores: false, html, alignment });
				}

				const responses = service.translateViaPivoting(first!, second!, messages, options);
				try {
					return readResponses(responses);
				} finally {
					responses.delete();
				}
			} finally {
				messages.delete();
				options.delete();
			}
		}

		const sequentialLatencies: number[] = [];
		let sequentialIntermediate: string[] = [];
		let sequentialLegOne: ReturnType<typeof readResponses> = [];
		let sequentialFinal: ReturnType<typeof readResponses> = [];
		for (let run = 0; run < 4; run++) {
			const startedAt = performance.now();
			const legOne = translate('uk-en', segments, false, true);
			const legTwo = translate(
				'en-es',
				legOne.map((record) => record.translatedText),
				false,
				true,
			);
			sequentialLatencies.push(performance.now() - startedAt);

			if (run === 0) {
				sequentialIntermediate = legOne.map((record) => record.translatedText);
				sequentialLegOne = legOne;
				sequentialFinal = legTwo;
			}
		}

		const pivotLatencies: number[] = [];
		let pivotFinal: ReturnType<typeof readResponses> = [];
		for (let run = 0; run < 4; run++) {
			const startedAt = performance.now();
			pivotFinal = pivot(segments, false, true);
			pivotLatencies.push(performance.now() - startedAt);
		}

		const sequentialHtml = (() => {
			const legOne = translate('uk-en', htmlSegments, true, true);
			const legTwo = translate(
				'en-es',
				legOne.map((record) => record.translatedText),
				true,
				true,
			);

			return { intermediate: legOne, final: legTwo };
		})();

		const pivotHtml = pivot(htmlSegments, true, true);
		const reversedMessages = new module.VectorString();
		reversedMessages.push_back(sourceText);
		const reversedOptions = new module.VectorResponseOptions();
		reversedOptions.push_back({ qualityScores: false, html: false, alignment: false });
		let reversedError: string | null = null;
		let reversedText: string | null = null;
		try {
			const reversedResponses = service.translateViaPivoting(
				second!,
				first!,
				reversedMessages,
				reversedOptions,
			);
			try {
				reversedText = reversedResponses.get(0)?.getTranslatedText() ?? null;
			} finally {
				reversedResponses.delete();
			}
		} catch (error) {
			reversedError = error instanceof Error ? error.message : String(error);
		} finally {
			reversedMessages.delete();
			reversedOptions.delete();
		}

		// One WASM call for many segments amortizes the per-call overhead, so the cost of a
		// segment falls as the segments share a call. The page path still sends one segment per
		// call, which is what this curve quantifies.
		const batchingParagraphs = Array.from(
			{ length: 16 },
			(_, index) => `Привіт, світ! Це тест перекладу номер ${index + 1}.`,
		);
		const batching: Record<string, { ms: number; perSegment: number }> = {};

		for (const size of [1, 2, 4, 8, 16]) {
			const runs: number[] = [];

			for (let run = 0; run < 3; run += 1) {
				const startedAt = performance.now();

				for (let offset = 0; offset < batchingParagraphs.length; offset += size) {
					translate('uk-en', batchingParagraphs.slice(offset, offset + size), false, true);
				}

				runs.push(performance.now() - startedAt);
			}

			const ms = median(runs);

			batching[String(size)] = { ms, perSegment: ms / batchingParagraphs.length };
		}

		const result = {
			sequential: {
				intermediate: sequentialIntermediate,
				final: sequentialFinal,
				latencyMs: {
					cold: sequentialLatencies[0],
					warm: sequentialLatencies.slice(1),
					medianWarm: median(sequentialLatencies.slice(1)),
				},
				html: {
					intermediate: sequentialHtml.intermediate,
					final: sequentialHtml.final,
					fingerprint: markerFingerprint(
						sequentialHtml.final.map((record) => record.translatedText).join('\n'),
					),
				},
			},
			pivot: {
				final: pivotFinal,
				latencyMs: {
					cold: pivotLatencies[0],
					warm: pivotLatencies.slice(1),
					medianWarm: median(pivotLatencies.slice(1)),
				},
				html: {
					final: pivotHtml,
					fingerprint: markerFingerprint(
						pivotHtml.map((record) => record.translatedText).join('\n'),
					),
				},
			},
			alignment: {
				sequentialLegOne: sequentialLegOne.map((record) => record.sentences),
				sequentialLegTwo: sequentialFinal.map((record) => record.sentences),
				pivot: pivotFinal.map((record) => record.sentences),
				sourceLengths: segments.map((segment) => segment.length),
				sourceUtf8Bytes: segments.map((segment) => Buffer.byteLength(segment, 'utf8')),
				pivotSourceBytesDecoded: pivotFinal.map((record) => {
					const bytes = Buffer.from(record.originalText, 'utf8');
					return record.sentences
						.map((sentence) =>
							bytes.subarray(sentence.source.begin, sentence.source.end).toString('utf8'),
						)
						.join(' ');
				}),
			},
			reversedError,
			reversedText,
			batching,
			memory: {
				baseline,
				loaded,
				finished: { rss: process.memoryUsage().rss, wasm: wasmBytes(module) },
			},
			emvalHandles: module.count_emval_handles?.() ?? null,
		};

		await writeFile(
			join(repoRoot, 'docs/benchmarks/pivot-spike.json'),
			`${JSON.stringify(result, null, 2)}\n`,
		);

		expect(result.pivot.final).toHaveLength(segments.length);
		expect(result.pivot.html.final).toHaveLength(htmlSegments.length);
		expect(sequentialHtml.final).toHaveLength(htmlSegments.length);

		service.delete();
		registry.disposeAll();
		await runtime.dispose();
	}, 180_000);
});
