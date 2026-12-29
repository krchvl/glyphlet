import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import { BergamotWorkerController } from '@/engine/worker/engine-worker';
import { loadBuiltinOverlays, rulesOfSets } from './builtin/registry';
import { composeSnapshot, EMPTY_SNAPSHOT } from './snapshot';
import { applyOverlayToSegment } from './pipeline';
import { findExactSegmentRule } from './fast-path';
import { findMatches } from './matcher';
import { selectEligibleRules } from './selector';
import { createTestRule } from './testing';
import { SENTENCE_SPANS_MAPPER } from './mappers/sentence-spans';
import type { EngineRuntimeDeps } from '@/engine/worker/engine-runtime';
import type { WorkerOutboundMessage, WorkerTranslateResult } from '@/engine/protocol';
import type { EngineSentenceRange } from './mapping';
import type { LanguagePair } from './selector';
import type { OverlayRule, OverlaySnapshot } from './types';

const ARTIFACT_PATHS = {
	glue: 'public/engine/bergamot-translator.js',
	wasm: 'public/engine/bergamot-translator.wasm',
};

// The same en→ru pair the shipped pilot set is authored for, so the ranges and the wording the
// layer reasons about here are the ones a user of that set would get.
const MODEL_FILES = {
	model: '.cache/bergamot-test-models/en-ru-base/model.enru.intgemm.alphas.bin',
	vocab: '.cache/bergamot-test-models/en-ru-base/vocab.enru.spm',
	lex: '.cache/bergamot-test-models/en-ru-base/lex.50.50.enru.s2t.bin',
};

const artifactsAvailable =
	[ARTIFACT_PATHS.glue, ARTIFACT_PATHS.wasm].every((path) =>
		existsSync(join(process.cwd(), path)),
	) && Object.values(MODEL_FILES).every((path) => existsSync(join(process.cwd(), path)));

const PAIR: LanguagePair = { sourceLanguage: 'en', targetLanguage: 'ru' };

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

function builtinsSnapshot(): OverlaySnapshot {
	return composeSnapshot({
		builtins: rulesOfSets(loadBuiltinOverlays().sets),
		userRules: [],
		revision: 0,
	});
}

function userSnapshot(rules: readonly OverlayRule[]): OverlaySnapshot {
	return composeSnapshot({ builtins: [], userRules: rules, revision: 1 });
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	return buffer.buffer.slice(
		buffer.byteOffset,
		buffer.byteOffset + buffer.byteLength,
	) as ArrayBuffer;
}

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type EngineAnswer = {
	readonly text: string;
	readonly sentences: readonly EngineSentenceRange[];
};

let translate: ((segment: string) => Promise<EngineAnswer>) | null = null;
let engineCalls = 0;

beforeAll(async () => {
	if (!artifactsAvailable) {
		return;
	}

	const repoRoot = process.cwd();
	const [glueSource, wasmBinary, modelBuffer, vocabBuffer, lexBuffer] = await Promise.all([
		readFile(join(repoRoot, ARTIFACT_PATHS.glue), 'utf8'),
		readFile(join(repoRoot, ARTIFACT_PATHS.wasm)),
		readFile(join(repoRoot, MODEL_FILES.model)),
		readFile(join(repoRoot, MODEL_FILES.vocab)),
		readFile(join(repoRoot, MODEL_FILES.lex)),
	]);

	const messages: WorkerOutboundMessage[] = [];

	// Test-scope evaluation of the pinned, hash-verified glue file, as the other engine
	// integration tests do it: production loads the same bytes through importScripts.
	const runtimeDeps: Partial<EngineRuntimeDeps> = {
		loadGlue: async () => {
			const factory = new Function(`${glueSource}\n;return loadBergamot;`)();

			return (config) => factory(config);
		},
		fetchWasmBinary: async () => toArrayBuffer(wasmBinary),
		getArtifactBaseUrl: () => '',
		webAssembly: globalThis.WebAssembly,
	};

	const controller = new BergamotWorkerController(
		{ postMessage: (message) => messages.push(message) },
		runtimeDeps,
	);

	async function respond(requestId: string) {
		const startedAt = Date.now();

		while (Date.now() - startedAt < 120_000) {
			const message = messages.find(
				(candidate) => candidate.type === 'response' && candidate.requestId === requestId,
			);

			if (message?.type === 'response') {
				if (!message.result.success) {
					throw new Error(message.result.error.message);
				}

				return message.result.data;
			}

			await flushAsync();
		}

		throw new Error(`Timed out waiting for a response to "${requestId}".`);
	}

	controller.handleMessage({ type: 'init', requestId: 'init-1', payload: {} });
	await respond('init-1');

	controller.handleMessage({
		type: 'loadModel',
		requestId: 'load-1',
		payload: {
			modelId: 'en-ru',
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			files: [
				{ role: 'model', data: toArrayBuffer(modelBuffer), alignment: 256 },
				{ role: 'lex', data: toArrayBuffer(lexBuffer), alignment: 64 },
				{ role: 'vocab', data: toArrayBuffer(vocabBuffer), alignment: 64 },
			],
		},
	});
	await respond('load-1');

	translate = async (segment: string): Promise<EngineAnswer> => {
		engineCalls += 1;

		controller.handleMessage({
			type: 'translate',
			requestId: `translate-${engineCalls}`,
			payload: { modelIds: ['en-ru'], segments: [segment], options: { html: false } },
		});

		const data = (await respond(`translate-${engineCalls}`)) as WorkerTranslateResult;
		const translated = data.segments[0];

		if (translated === undefined) {
			throw new Error(`The engine returned no segment for "${segment}".`);
		}

		return { text: translated.text, sentences: translated.sentences };
	};
}, 180_000);

async function engine(segment: string): Promise<EngineAnswer> {
	if (translate === null) {
		throw new Error('The engine was not started: the pinned artifacts are missing.');
	}

	return translate(segment);
}

describe.skipIf(!artifactsAvailable)('Dictionary layer against the pinned Bergamot build', () => {
	// The case the layer exists for: a short interface phrase whose wording must not depend on what
	// the model happens to produce, settled before the model is involved at all.
	it('answers a phrase the segment consists of without reaching the engine', async () => {
		const callsBefore = engineCalls;
		const rule = findExactSegmentRule({ text: 'Skip', snapshot: builtinsSnapshot(), pair: PAIR });

		expect(rule?.target).toBe('Пропустить');
		expect(engineCalls).toBe(callsBefore);
	});

	// Everything the post-translation branch decides on is built on the ranges the build does
	// expose, so their shape and their stability are worth pinning against the real response.
	it('reads the sentence ranges a real response reports as usable', async () => {
		const segment = 'Saved successfully. The link has expired.';
		const answer = await engine(segment);
		const sourceBytes = ENCODER.encode(segment);
		const chunks: string[] = [];

		expect(answer.sentences.length).toBeGreaterThan(1);

		let previousSourceEnd = 0;

		for (const sentence of answer.sentences) {
			const source = DECODER.decode(sourceBytes.slice(sentence.source.begin, sentence.source.end));

			expect(source.trim().length).toBeGreaterThan(0);
			// The separators between sentences belong to no range, so a later sentence may start
			// after the previous one ended; nothing may overlap or run backwards.
			expect(sentence.source.begin).toBeGreaterThanOrEqual(previousSourceEnd);
			expect(sentence.source.end).toBeLessThanOrEqual(sourceBytes.length);
			previousSourceEnd = sentence.source.end;
			chunks.push(source);
		}

		expect(chunks.join(' ').replace(/\s+/gu, '')).toBe(segment.replace(/\s+/gu, ''));

		const again = await engine(segment);

		expect(again.sentences).toEqual(answer.sentences);
		expect(again.text).toBe(answer.text);
	});

	// A rule that covers one reported sentence end to end has an unambiguous range, which is the
	// only case this stage is allowed to rewrite.
	it('replaces a sentence the phrase covers and leaves the neighbouring one alone', async () => {
		const segment = 'The download is in progress. Skip';
		const answer = await engine(segment);
		const last = answer.sentences.at(-1);

		expect(last).toBeDefined();

		const targetBytes = ENCODER.encode(answer.text);
		const head = DECODER.decode(targetBytes.slice(0, last?.target.begin ?? 0));
		const engineTail = DECODER.decode(
			targetBytes.slice(last?.target.begin ?? 0, last?.target.end ?? 0),
		);

		expect(engineTail.trim().length).toBeGreaterThan(0);

		const outcome = applyOverlayToSegment({
			snapshot: builtinsSnapshot(),
			pair: PAIR,
			mapper: SENTENCE_SPANS_MAPPER,
			format: 'text',
			matchText: segment,
			targetText: answer.text,
			sentences: answer.sentences,
		});

		expect(outcome.degraded).toBe(false);
		expect(outcome.appliedCount).toBe(1);
		expect(outcome.text).toBe(`${head}Пропустить`);
	});

	it('leaves the engine output bit-identical where no phrase applies', async () => {
		const segment = 'The download is in progress. Skip';
		const answer = await engine(segment);
		const withoutRules = applyOverlayToSegment({
			snapshot: EMPTY_SNAPSHOT,
			pair: PAIR,
			mapper: SENTENCE_SPANS_MAPPER,
			format: 'text',
			matchText: segment,
			targetText: answer.text,
			sentences: answer.sentences,
		});

		expect(withoutRules.text).toBe(answer.text);
		expect(withoutRules.appliedCount).toBe(0);
		expect(withoutRules.skippedCount).toBe(0);
		expect(withoutRules.degraded).toBe(false);

		const otherPair = applyOverlayToSegment({
			snapshot: builtinsSnapshot(),
			pair: { sourceLanguage: 'ru', targetLanguage: 'en' },
			mapper: SENTENCE_SPANS_MAPPER,
			format: 'text',
			matchText: segment,
			targetText: answer.text,
			sentences: answer.sentences,
		});

		expect(otherPair.text).toBe(answer.text);
		expect(otherPair.appliedCount).toBe(0);
	});

	// The limitation the interface states to the user, asserted on a real response rather than on a
	// fixture: a term inside a sentence is found and reported, and never written into the output.
	it('finds a term inside a sentence but does not inject it', async () => {
		const segment = 'The download is in progress.';
		const answer = await engine(segment);
		const snapshot = userSnapshot([createTestRule('download', 'download', 'загрузка')]);
		const matches = findMatches(segment, selectEligibleRules(snapshot, PAIR));

		expect(matches.matches.length).toBeGreaterThan(0);

		const outcome = applyOverlayToSegment({
			snapshot,
			pair: PAIR,
			mapper: SENTENCE_SPANS_MAPPER,
			format: 'text',
			matchText: segment,
			targetText: answer.text,
			sentences: answer.sentences,
		});

		expect(outcome.text).toBe(answer.text);
		expect(outcome.appliedCount).toBe(0);
		expect(outcome.skippedCount).toBeGreaterThan(0);
		expect(SENTENCE_SPANS_MAPPER.canMapPartial).toBe(false);
	});

	// Marked segments are the case the ranges cannot address: they point into the serialization the
	// engine was given, so rewriting from them could drop a marker the renderer requires.
	it('does not rewrite a marked html segment', async () => {
		const segment = 'Skip';
		const answer = await engine(segment);
		const outcome = applyOverlayToSegment({
			snapshot: builtinsSnapshot(),
			pair: PAIR,
			mapper: SENTENCE_SPANS_MAPPER,
			format: 'html',
			matchText: segment,
			targetText: answer.text,
			sentences: answer.sentences,
		});

		expect(outcome.text).toBe(answer.text);
		expect(outcome.appliedCount).toBe(0);
	});
});
