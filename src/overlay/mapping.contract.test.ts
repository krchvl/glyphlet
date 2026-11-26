import { describe, expect, it } from 'vitest';

import { NO_SPAN_MAPPER } from './mapping';
import { SPAN_MAPPERS } from './mappers/sentence-spans';
import { createTestRule, sentenceRanges } from './testing';
import type { SpanMapInput, SpanMapper } from './mapping';
import type { OverlayMatch } from './types';

type MapperFixture = {
	readonly name: string;
	readonly input: SpanMapInput;
};

const SOURCE = 'Skip intro. Saved successfully.';
const TRANSLATION = 'Пропустить заставку. Успешно сохранено.';
const SENTENCES = sentenceRanges(
	['Skip intro.', ' Saved successfully.'],
	['Пропустить заставку.', ' Успешно сохранено.'],
);

function fixtureFixtures(): MapperFixture[] {
	return [
		{
			name: 'a segment that is one rule',
			input: input(
				'Skip',
				'Пропустить',
				[wholeSegment('Skip', 'Пропустить')],
				sentenceRanges(['Skip'], ['Пропустить']),
			),
		},
		{
			name: 'two sentence-covering rules',
			input: {
				sourceText: SOURCE,
				translatedText: TRANSLATION,
				matches: [
					range('first', SOURCE, 'Skip intro.', true),
					range('second', SOURCE, 'Saved successfully.', true),
				],
				sentences: SENTENCES,
				format: 'text',
			},
		},
		{
			name: 'a term inside a sentence',
			input: input(SOURCE, TRANSLATION, [range('inner', SOURCE, 'intro', true)], SENTENCES),
		},
		{
			name: 'a segment without any engine ranges',
			input: input(SOURCE, TRANSLATION, [range('second', SOURCE, 'Saved successfully.', true)], []),
		},
		{
			name: 'engine ranges that contradict each other',
			input: {
				sourceText: SOURCE,
				translatedText: TRANSLATION,
				matches: [range('first', SOURCE, 'Skip intro.', true)],
				sentences: [
					{ source: { begin: 11, end: 31 }, target: { begin: 20, end: 39 } },
					{ source: { begin: 0, end: 11 }, target: { begin: 0, end: 20 } },
				],
				format: 'text',
			},
		},
		{
			name: 'ranges that run past the translated text',
			input: {
				sourceText: SOURCE,
				translatedText: TRANSLATION,
				matches: [range('first', SOURCE, 'Skip intro.', true)],
				sentences: [{ source: { begin: 0, end: 11 }, target: { begin: 0, end: 999 } }],
				format: 'text',
			},
		},
		{
			name: 'a match the matcher did not select',
			input: input(SOURCE, TRANSLATION, [range('left', SOURCE, 'Skip', false)], SENTENCES),
		},
	];
}

const ACTIVE_MAPPERS = SPAN_MAPPERS.filter((mapper) => mapper.canApplyPost);

for (const mapper of ACTIVE_MAPPERS) {
	for (const fixture of fixtureFixtures()) {
		describe(`${mapper.id} / ${fixture.name}`, () => {
			const candidates = mapper.map(fixture.input);

			it('answers every match exactly once', () => {
				expect(candidates).toHaveLength(fixture.input.matches.length);
				expect(candidates.map((candidate) => candidate.match)).toEqual(fixture.input.matches);
			});

			it('keeps an exact target inside the translated text and off a surrogate pair', () => {
				for (const candidate of candidates.filter(isExact)) {
					const target = targetOf(candidate);

					expect(Number.isInteger(target.start)).toBe(true);
					expect(Number.isInteger(target.end)).toBe(true);
					expect(target.start).toBeGreaterThanOrEqual(0);
					expect(target.end).toBeLessThanOrEqual(fixture.input.translatedText.length);
					expect(target.end).toBeGreaterThanOrEqual(target.start);
					expect(splitsSurrogate(fixture.input.translatedText, target.start)).toBe(false);
					expect(splitsSurrogate(fixture.input.translatedText, target.end)).toBe(false);
				}
			});

			it('gives disjoint matches disjoint and ordered targets', () => {
				const exact = candidates.filter(isExact).map((candidate) => ({
					match: candidate.match,
					target: targetOf(candidate),
				}));

				for (const left of exact) {
					for (const right of exact) {
						if (left === right) {
							continue;
						}

						expect(
							left.target.start < right.target.end && left.target.end > right.target.start,
						).toBe(false);

						if (left.match.start < right.match.start) {
							expect(left.target.start).toBeLessThan(right.target.start);
						}
					}
				}
			});

			it('repeats itself for the same input', () => {
				expect(candidates.map(view)).toEqual(mapper.map(fixture.input).map(view));
			});

			it('refuses to place a range into a serialized html payload', () => {
				const html = mapper.map({ ...fixture.input, format: 'html' });

				expect(html.every((candidate) => !isExact(candidate))).toBe(true);
			});
		});
	}
}

describe('NO_SPAN_MAPPER', () => {
	it('claims no capability and produces no candidates', () => {
		expect(NO_SPAN_MAPPER.canApplyPost).toBe(false);
		expect(NO_SPAN_MAPPER.canMapPartial).toBe(false);
		expect(
			NO_SPAN_MAPPER.map(
				input(SOURCE, TRANSLATION, [range('inner', SOURCE, 'intro', true)], SENTENCES),
			),
		).toEqual([]);
	});
});

type Candidate = ReturnType<SpanMapper['map']>[number];

function isExact(candidate: Candidate): boolean {
	return candidate.status === 'exact' && candidate.target !== null;
}

function targetOf(candidate: Candidate): { start: number; end: number } {
	return candidate.target as { start: number; end: number };
}

function view(candidate: Candidate) {
	return { status: candidate.status, target: candidate.target };
}

function input(
	sourceText: string,
	translatedText: string,
	matches: readonly OverlayMatch[],
	sentences: SpanMapInput['sentences'],
): SpanMapInput {
	return { sourceText, translatedText, matches, sentences, format: 'text' };
}

function wholeSegment(source: string, target: string): OverlayMatch {
	const rule = createTestRule('whole', source, target);

	return {
		rule,
		start: 0,
		end: source.length,
		coversWholeSegment: true,
		selected: true,
		conflict: null,
	};
}

function range(id: string, sourceText: string, needle: string, selected: boolean): OverlayMatch {
	const start = sourceText.indexOf(needle);
	const rule = createTestRule(id, needle, `${id} replacement`);

	return {
		rule,
		start,
		end: start + needle.length,
		coversWholeSegment: start === 0 && start + needle.length === sourceText.length,
		selected,
		conflict: null,
	};
}

function splitsSurrogate(text: string, index: number): boolean {
	if (index <= 0 || index >= text.length) {
		return false;
	}

	const before = text.charCodeAt(index - 1);
	const after = text.charCodeAt(index);

	return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}
