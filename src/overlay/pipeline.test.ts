import { describe, expect, it } from 'vitest';

import { SENTENCE_SPANS_MAPPER } from './mappers/sentence-spans';
import { NO_SPAN_MAPPER } from './mapping';
import { EMPTY_SNAPSHOT, composeSnapshot } from './snapshot';
import { applyOverlayToSegment } from './pipeline';
import { createTestRule, sentenceRanges } from './testing';
import type { OverlaySegmentInput } from './pipeline';
import type { OverlaySnapshot } from './types';

const PAIR = { sourceLanguage: 'en', targetLanguage: 'ru' };

type RuleFixture = readonly [id: string, source: string, target: string];

function snapshotOf(...rules: readonly RuleFixture[]): OverlaySnapshot {
	return composeSnapshot({
		builtins: [],
		userRules: rules.map(([id, source, target], index) =>
			createTestRule(id, source, target, {
				sourceLanguage: PAIR.sourceLanguage,
				targetLanguage: PAIR.targetLanguage,
				priority: index,
			}),
		),
		revision: 1,
	});
}

function inputOf(overrides: Partial<OverlaySegmentInput> = {}): OverlaySegmentInput {
	return {
		snapshot: EMPTY_SNAPSHOT,
		pair: PAIR,
		mapper: SENTENCE_SPANS_MAPPER,
		format: 'text',
		matchText: 'Skip',
		targetText: 'Пропустить',
		sentences: sentenceRanges(['Skip'], ['Пропустить']),
		...overrides,
	};
}

describe('applyOverlayToSegment', () => {
	it('leaves the engine text alone when the snapshot carries no rules', () => {
		const outcome = applyOverlayToSegment(inputOf({ targetText: 'Обход' }));

		expect(outcome).toEqual({
			text: 'Обход',
			appliedCount: 0,
			skippedCount: 0,
			degraded: false,
		});
	});

	it('searches matches in matchText and writes only into targetText', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить']),
				matchText: 'Skip',
				targetText: 'Skip this',
				sentences: sentenceRanges(['Skip'], ['Skip this']),
			}),
		);

		expect(outcome.text).toBe('Пропустить');

		const swapped = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить']),
				matchText: 'Пропустить',
				targetText: 'Skip',
				sentences: sentenceRanges(['Пропустить'], ['Skip']),
			}),
		);

		expect(swapped.text).toBe('Skip');
		expect(swapped.appliedCount).toBe(0);
	});

	it('leaves the engine text alone when no rule matches', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-save', 'Save', 'Сохранить']),
				matchText: 'Skip',
				targetText: 'Пропустить',
			}),
		);

		expect(outcome.text).toBe('Пропустить');
		expect(outcome.appliedCount).toBe(0);
	});

	it('leaves the engine text alone for a rule of another directional pair', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: composeSnapshot({
					builtins: [],
					userRules: [
						// The same term, but written for a Russian → English request: an English →
						// Russian translation may not pick it up.
						createTestRule('x-skip', 'Skip', 'Пропустить', {
							sourceLanguage: 'ru',
							targetLanguage: 'en',
						}),
					],
					revision: 1,
				}),
				targetText: 'Obход',
			}),
		);

		expect(outcome.text).toBe('Obход');
		expect(outcome.appliedCount).toBe(0);
	});

	it('rewrites a segment the whole of which is one rule', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить шаги']),
				targetText: 'Skip this',
			}),
		);

		expect(outcome.text).toBe('Пропустить шаги');
		expect(outcome.appliedCount).toBe(1);
		expect(outcome.degraded).toBe(false);
	});

	it('rewrites one sentence of a multi-sentence segment and keeps the rest', () => {
		const source = 'Skip\nSaved successfully.';
		const translated = 'Пропустить\nСпасён удачно.';

		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Шаг пропустить']),
				matchText: source,
				targetText: translated,
				sentences: sentenceRanges(
					['Skip\n', 'Saved successfully.'],
					['Пропустить\n', 'Спасён удачно.'],
				),
			}),
		);

		expect(outcome.text).toBe('Шаг пропустить\nСпасён удачно.');
		expect(outcome.appliedCount).toBe(1);
	});

	it('skips a term that does not fill its sentence because punctuation is left over', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Шаг пропустить']),
				matchText: 'Skip. Saved successfully.',
				targetText: 'Пропустить. Спасён удачно.',
				sentences: sentenceRanges(
					['Skip. ', 'Saved successfully.'],
					['Пропустить. ', 'Спасён удачно.'],
				),
			}),
		);

		expect(outcome.text).toBe('Пропустить. Спасён удачно.');
		expect(outcome.skippedCount).toBe(1);
	});

	it('reports the skipped count when a term only partly fills a sentence', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить']),
				matchText: 'Do not skip this step',
				targetText: 'Не обход этот шаг',
				sentences: sentenceRanges(['Do not skip this step'], ['Не обход этот шаг']),
			}),
		);

		expect(outcome.text).toBe('Не обход этот шаг');
		expect(outcome.appliedCount).toBe(0);
		expect(outcome.skippedCount).toBe(1);
		expect(outcome.degraded).toBe(false);
	});

	it('skips every match when the mapper cannot post-apply', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить']),
				mapper: NO_SPAN_MAPPER,
				targetText: 'Skip this',
			}),
		);

		expect(outcome.text).toBe('Skip this');
		expect(outcome.appliedCount).toBe(0);
	});

	it('keeps html segments untouched because the engine ranges address the marker serialization', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить шаги']),
				format: 'html',
				targetText: 'Skip this',
			}),
		);

		expect(outcome.text).toBe('Skip this');
		expect(outcome.skippedCount).toBe(1);
	});

	it('degrades to the engine text when a mapper vouches for a range the text does not have', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить шаги']),
				targetText: 'Skip this',
				mapper: {
					...SENTENCE_SPANS_MAPPER,
					map: (mapInput) =>
						mapInput.matches.map((match) => ({
							match,
							status: 'exact' as const,
							target: { start: 0, end: mapInput.translatedText.length + 5 },
						})),
				},
			}),
		);

		expect(outcome.text).toBe('Skip this');
		expect(outcome.appliedCount).toBe(0);
		expect(outcome.degraded).toBe(true);
	});

	it('degrades to the engine text when a mapper rejects', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-skip', 'Skip', 'Пропустить шаги']),
				targetText: 'Skip this',
				mapper: {
					...SENTENCE_SPANS_MAPPER,
					map: () => {
						throw new Error('mapper defect');
					},
				},
			}),
		);

		expect(outcome.text).toBe('Skip this');
		expect(outcome.degraded).toBe(false);
	});

	it('skips a sentence-level match when the engine reported no ranges at all', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-save', 'Save', 'Сохранить']),
				matchText: 'Skip. Save.',
				targetText: 'Пропустить. Сохранить.',
				sentences: [],
			}),
		);

		expect(outcome.text).toBe('Пропустить. Сохранить.');
		expect(outcome.appliedCount).toBe(0);
		expect(outcome.skippedCount).toBe(1);
	});

	it('treats a missing sentence list as no ranges rather than an error', () => {
		const outcome = applyOverlayToSegment(
			inputOf({
				snapshot: snapshotOf(['b-save', 'Save', 'Сохранить']),
				matchText: 'Skip. Save.',
				targetText: 'Пропустить. Сохранить.',
				sentences: undefined as unknown as OverlaySegmentInput['sentences'],
			}),
		);

		expect(outcome.text).toBe('Пропустить. Сохранить.');
		expect(outcome.skippedCount).toBe(1);
	});
});
