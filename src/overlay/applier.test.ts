import { describe, expect, it } from 'vitest';

import { applyOverlay, applyOverlaySafely } from './applier';
import { SENTENCE_SPANS_MAPPER } from './mappers/sentence-spans';
import { createTestRule, sentenceRanges } from './testing';
import type { EngineSentenceRange, SpanCandidate } from './mapping';
import type { ApplyOverlayInput } from './applier';
import type { OverlayMatch, OverlayRule } from './types';

const SOURCE = 'Skip intro. Saved successfully.';
const TRANSLATION = 'Пропустить заставку. Успешно сохранено.';
const SENTENCES = sentenceRanges(
	['Skip intro.', ' Saved successfully.'],
	['Пропустить заставку.', ' Успешно сохранено.'],
);

function overlayOf(
	sourceText: string,
	translatedText: string,
	matches: readonly OverlayMatch[],
	sentences: readonly EngineSentenceRange[],
) {
	const candidates = SENTENCE_SPANS_MAPPER.map({
		sourceText,
		translatedText,
		matches,
		sentences,
		format: 'text',
	});

	return applyOverlay({ sourceText, translatedText, matches, candidates });
}

function segmentMatch(rule: OverlayRule, sourceText: string): OverlayMatch {
	return {
		rule,
		start: 0,
		end: sourceText.length,
		coversWholeSegment: true,
		selected: true,
		conflict: null,
	};
}

function sentenceMatch(rule: OverlayRule, sourceText: string, needle: string): OverlayMatch {
	const start = sourceText.indexOf(needle);

	return {
		rule,
		start,
		end: start + needle.length,
		coversWholeSegment: false,
		selected: true,
		conflict: null,
	};
}

describe('applyOverlay', () => {
	it('leaves the engine output untouched without matches', () => {
		const result = overlayOf(SOURCE, TRANSLATION, [], SENTENCES);

		expect(result.text).toBe(TRANSLATION);
		expect(result.appliedCount).toBe(0);
		expect(result.degraded).toBe(false);
	});

	it('replaces the translation of a whole segment', () => {
		const rule = createTestRule('skip', 'Skip', 'Пропустить');
		const result = overlayOf(
			'Skip',
			'Пропустить что-то',
			[segmentMatch(rule, 'Skip')],
			sentenceRanges(['Skip'], ['Пропустить что-то']),
		);

		expect(result.text).toBe('Пропустить');
		expect(result.appliedCount).toBe(1);
	});

	it('keeps the spacing around a whole segment rule', () => {
		const rule = createTestRule('skip', 'Skip', 'Пропустить шаги');
		const sourceText = '  Skip  ';
		const translatedText = '  Пропустить  ';

		const result = overlayOf(
			sourceText,
			translatedText,
			[segmentMatch(rule, sourceText)],
			sentenceRanges([sourceText], [translatedText]),
		);

		expect(result.text).toBe('  Пропустить шаги  ');
	});

	it('replaces one sentence and leaves its neighbour as the engine wrote it', () => {
		const rule = createTestRule('saved', 'Saved successfully.', 'Сохранено.');
		const result = overlayOf(
			SOURCE,
			TRANSLATION,
			[sentenceMatch(rule, SOURCE, 'Saved successfully.')],
			SENTENCES,
		);

		expect(result.text).toBe('Пропустить заставку. Сохранено.');
		expect(result.decisions[0]?.applied).toBe(true);
	});

	it('applies two sentence rules in one pass', () => {
		const first = createTestRule('skip-intro', 'Skip intro.', 'Пропуск.');
		const second = createTestRule('saved', 'Saved successfully.', 'Сохранено.');
		const result = overlayOf(
			SOURCE,
			TRANSLATION,
			[
				sentenceMatch(first, SOURCE, 'Skip intro.'),
				sentenceMatch(second, SOURCE, 'Saved successfully.'),
			],
			SENTENCES,
		);

		expect(result.text).toBe('Пропуск. Сохранено.');
		expect(result.appliedCount).toBe(2);
	});

	it('does not reach inside a sentence', () => {
		const rule = createTestRule('intro', 'intro', 'вступление');
		const result = overlayOf(
			SOURCE,
			TRANSLATION,
			[sentenceMatch(rule, SOURCE, 'intro')],
			SENTENCES,
		);

		expect(result.text).toBe(TRANSLATION);
		expect(result.decisions[0]?.reason).toBe('partial_span');
		expect(result.degraded).toBe(false);
	});

	it('ignores a match the matcher did not select', () => {
		const rule = createTestRule('loser', 'Skip intro.', 'X');
		const match = { ...sentenceMatch(rule, SOURCE, 'Skip intro.'), selected: false };
		const result = overlayOf(SOURCE, TRANSLATION, [match], SENTENCES);

		expect(result.text).toBe(TRANSLATION);
		expect(result.decisions[0]?.reason).toBe('not_selected');
	});

	it('follows the register of the matched source text', () => {
		const rule = createTestRule('saved', 'Saved successfully.', 'Сохранено', {
			targetCase: 'match_source',
		});
		const sourceText = 'SAVED SUCCESSFULLY.';
		const result = overlayOf(
			sourceText,
			'Успешно сохранено.',
			[sentenceMatch(rule, sourceText, 'SAVED SUCCESSFULLY.')],
			sentenceRanges([sourceText], ['Успешно сохранено.']),
		);

		expect(result.text).toBe('СОХРАНЕНО');
	});

	it('reports a defect instead of writing a wrong range', () => {
		const rule = createTestRule('saved', 'Saved successfully.', 'Сохранено.');
		const match = sentenceMatch(rule, SOURCE, 'Saved successfully.');
		const candidates: SpanCandidate[] = [
			{
				match,
				status: 'exact',
				target: { start: TRANSLATION.length - 3, end: TRANSLATION.length + 4 },
			},
		];

		const result = applyOverlay({
			sourceText: SOURCE,
			translatedText: TRANSLATION,
			matches: [match],
			candidates,
		});

		expect(result.text).toBe(TRANSLATION);
		expect(result.degraded).toBe(true);
		expect(result.decisions[0]?.reason).toBe('invalid_span');
	});

	it('applies the first of two candidates fighting for one range', () => {
		const rule = createTestRule('saved', 'Saved successfully.', 'Сохранено.');
		const first = sentenceMatch(rule, SOURCE, 'Saved successfully.');
		const second = { ...first, end: first.end - 1 };
		const candidates: SpanCandidate[] = [
			{ match: first, status: 'exact', target: { start: 20, end: 39 } },
			{ match: second, status: 'exact', target: { start: 21, end: 30 } },
		];

		const result = applyOverlay({
			sourceText: SOURCE,
			translatedText: TRANSLATION,
			matches: [first, second],
			candidates,
		});

		expect(result.appliedCount).toBe(1);
		expect(result.skippedCount).toBe(1);
		expect(result.degraded).toBe(true);
	});

	it('treats a candidate list that does not line up with the matches as a defect', () => {
		const rule = createTestRule('saved', 'Saved successfully.', 'Сохранено.');
		const match = sentenceMatch(rule, SOURCE, 'Saved successfully.');
		const result = applyOverlay({
			sourceText: SOURCE,
			translatedText: TRANSLATION,
			matches: [match],
			candidates: [],
		});

		expect(result.text).toBe(TRANSLATION);
		expect(result.degraded).toBe(true);
		expect(result.skippedCount).toBe(1);
	});
});

describe('applyOverlaySafely', () => {
	it('returns the same result as the plain call while everything holds together', () => {
		const rule = createTestRule('saved', 'Saved successfully.', 'Сохранено.');
		const matches = [sentenceMatch(rule, SOURCE, 'Saved successfully.')];
		const candidates = SENTENCE_SPANS_MAPPER.map({
			sourceText: SOURCE,
			translatedText: TRANSLATION,
			matches,
			sentences: SENTENCES,
			format: 'text',
		});
		const input: ApplyOverlayInput = {
			sourceText: SOURCE,
			translatedText: TRANSLATION,
			matches,
			candidates,
		};

		expect(applyOverlaySafely(input)).toEqual(applyOverlay(input));
	});

	it('keeps the engine output when the layer throws', () => {
		const rule = createTestRule('saved', 'Saved successfully.', 'Сохранено.');
		const matches = [sentenceMatch(rule, SOURCE, 'Saved successfully.')];
		const hostile = new Proxy([] as SpanCandidate[], {
			get: (_target, property) => {
				if (property === 'length') {
					return 1;
				}

				throw new Error('storage went away');
			},
		});

		const result = applyOverlaySafely({
			sourceText: SOURCE,
			translatedText: TRANSLATION,
			matches,
			candidates: hostile,
		});

		expect(result.text).toBe(TRANSLATION);
		expect(result.degraded).toBe(true);
		expect(result.appliedCount).toBe(0);
	});
});
