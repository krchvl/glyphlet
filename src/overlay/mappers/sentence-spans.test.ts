import { describe, expect, it } from 'vitest';

import { SENTENCE_SPANS_MAPPER } from './sentence-spans';
import { createTestRule, sentenceRanges } from '../testing';
import type { SpanMapInput } from '../mapping';
import type { OverlayMatch } from '../types';

const SOURCE = 'Skip intro. Saved successfully.';
const TRANSLATION = 'Пропустить заставку. Успешно сохранено.';
const SENTENCES = sentenceRanges(
	['Skip intro.', ' Saved successfully.'],
	['Пропустить заставку.', ' Успешно сохранено.'],
);

function mapperInput(overrides: Partial<SpanMapInput> = {}): SpanMapInput {
	return {
		sourceText: SOURCE,
		translatedText: TRANSLATION,
		matches: [],
		sentences: SENTENCES,
		format: 'text',
		...overrides,
	};
}

function matchFor(needle: string, selected = true): OverlayMatch {
	const start = SOURCE.indexOf(needle);
	const rule = createTestRule(needle, needle, 'X');

	return {
		rule,
		start,
		end: start + needle.length,
		coversWholeSegment: start === 0 && start + needle.length === SOURCE.length,
		selected,
		conflict: null,
	};
}

function wholeSegmentMatch(source: string): OverlayMatch {
	return {
		rule: createTestRule('whole', source, 'X'),
		start: 0,
		end: source.length,
		coversWholeSegment: true,
		selected: true,
		conflict: null,
	};
}

describe('SENTENCE_SPANS_MAPPER capabilities', () => {
	it('post-translates but cannot reach inside a sentence', () => {
		expect(SENTENCE_SPANS_MAPPER.id).toBe('sentence-spans');
		expect(SENTENCE_SPANS_MAPPER.canApplyPost).toBe(true);
		expect(SENTENCE_SPANS_MAPPER.canMapPartial).toBe(false);
	});
});

describe('SENTENCE_SPANS_MAPPER coverage', () => {
	it('replaces the whole translation when the segment is the rule', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({
				sourceText: 'Skip',
				translatedText: 'Пропустить',
				matches: [wholeSegmentMatch('Skip')],
				sentences: sentenceRanges(['Skip'], ['Пропустить']),
			}),
		);

		expect(candidates[0]?.status).toBe('exact');
		expect(candidates[0]?.target).toEqual({ start: 0, end: 'Пропустить'.length });
	});

	it('replaces a whole source sentence with its own translation', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({ matches: [matchFor('Saved successfully.')] }),
		);

		expect(candidates[0]?.status).toBe('exact');
		expect(
			TRANSLATION.slice(candidates[0]?.target?.start ?? 0, candidates[0]?.target?.end ?? 0),
		).toBe('Успешно сохранено.');
	});

	it('tolerates the whitespace the engine puts in front of a sentence', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({
				matches: [{ ...matchFor('Saved successfully.'), start: 12, end: 31 }],
				sentences: sentenceRanges(
					['Skip intro. ', 'Saved successfully.'],
					['Пропустить заставку. ', 'Успешно сохранено.'],
				),
			}),
		);

		expect(candidates[0]?.status).toBe('exact');
	});

	it('marks a term that sits inside a sentence as partial', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(mapperInput({ matches: [matchFor('intro')] }));

		expect(candidates[0]?.status).toBe('partial');
		expect(candidates[0]?.target).toBeNull();
	});

	it('marks a term the sentence ranges do not reach as invalid', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({ matches: [matchFor('intro')], sentences: [] }),
		);

		expect(candidates[0]?.status).toBe('invalid');
	});

	it('still resolves a whole segment when the engine returned no ranges', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({
				sourceText: 'Skip',
				translatedText: 'Пропустить',
				matches: [wholeSegmentMatch('Skip')],
				sentences: [],
			}),
		);

		expect(candidates[0]?.status).toBe('exact');
	});
});

describe('SENTENCE_SPANS_MAPPER range conversion', () => {
	it('converts UTF-8 byte ranges into UTF-16 indexes', () => {
		const source = 'Готово \u{1f600}. Skip';
		const translated = 'Готово \u{1f600}. Пропущено';
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({
				sourceText: source,
				translatedText: translated,
				matches: [
					{
						rule: createTestRule('skip', 'Skip', 'X'),
						start: source.indexOf('Skip'),
						end: source.length,
						coversWholeSegment: false,
						selected: true,
						conflict: null,
					},
				],
				sentences: sentenceRanges(
					['Готово \u{1f600}. ', 'Skip'],
					['Готово \u{1f600}. ', 'Пропущено'],
				),
			}),
		);

		const target = candidates[0]?.target;

		expect(candidates[0]?.status).toBe('exact');
		expect(translated.slice(target?.start ?? 0, target?.end ?? 0)).toBe('Пропущено');
	});

	it('refuses every range that starts inside a multi byte sequence', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({
				matches: [matchFor('intro')],
				sentences: [{ source: { begin: 0, end: 11 }, target: { begin: 0, end: 13 } }],
			}),
		);

		expect(candidates[0]?.status).toBe('invalid');
	});

	it('refuses ranges that are not in the order the engine promised', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({
				matches: [matchFor('Saved successfully.')],
				sentences: [
					{ source: { begin: 11, end: 31 }, target: { begin: 20, end: 39 } },
					{ source: { begin: 0, end: 11 }, target: { begin: 0, end: 20 } },
				],
			}),
		);

		expect(candidates[0]?.status).toBe('invalid');
	});
});

describe('SENTENCE_SPANS_MAPPER html', () => {
	it('keeps the marker serialization out of reach', () => {
		const candidates = SENTENCE_SPANS_MAPPER.map(
			mapperInput({ format: 'html', matches: [matchFor('Saved successfully.')] }),
		);

		expect(candidates.every((candidate) => candidate.status === 'invalid')).toBe(true);
	});
});
