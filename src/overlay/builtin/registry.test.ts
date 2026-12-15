import { describe, expect, it } from 'vitest';

import { applyOverlay } from '../applier';
import { SENTENCE_SPANS_MAPPER } from '../mappers/sentence-spans';
import { findMatches } from '../matcher';
import { composeSnapshot } from '../snapshot';
import { selectEligibleRules } from '../selector';
import { sentenceRanges } from '../testing';
import { loadBuiltinOverlays, rulesOfSets } from './registry';
import { builtinRulesOf, validateBuiltinOverlayManifest } from './manifest-schema';

const GERMAN_SET = {
	schemaVersion: 1,
	id: 'test.de-ru.ui-phrases',
	version: '1',
	name: 'Synthetic German set',
	sourceLanguage: 'de',
	targetLanguage: 'ru',
	provenance: 'glyphlet-authored',
	license: 'CC0-1.0',
	entries: [
		{ source: 'Weiter', target: 'Далее' },
		{ source: 'Bitte weiter.', target: 'Пожалуйста, далее.' },
	],
};

function manifestOf(overrides: Record<string, unknown>): unknown {
	return { ...structuredClone(GERMAN_SET), ...overrides };
}

describe('validateBuiltinOverlayManifest', () => {
	it('accepts the synthetic set as it stands', () => {
		const result = validateBuiltinOverlayManifest(GERMAN_SET);

		expect(result.success).toBe(true);
	});

	it('rejects an unknown schema version', () => {
		expect(validateBuiltinOverlayManifest(manifestOf({ schemaVersion: 2 })).success).toBe(false);
	});

	it('rejects a set that translates a language into itself', () => {
		expect(
			validateBuiltinOverlayManifest(manifestOf({ sourceLanguage: 'de', targetLanguage: 'de' }))
				.success,
		).toBe(false);
	});

	it('rejects a regional tag the catalog does not carry', () => {
		expect(validateBuiltinOverlayManifest(manifestOf({ sourceLanguage: 'de-AT' })).success).toBe(
			false,
		);
	});

	it('rejects a set identifier that is not a slug', () => {
		expect(validateBuiltinOverlayManifest(manifestOf({ id: 'German Set' })).success).toBe(false);
	});

	it('rejects a set without a license or provenance', () => {
		expect(validateBuiltinOverlayManifest(manifestOf({ license: '' })).success).toBe(false);
		expect(validateBuiltinOverlayManifest(manifestOf({ provenance: 'scraped' })).success).toBe(
			false,
		);
	});

	it('rejects an empty entry list and an overlong one', () => {
		expect(validateBuiltinOverlayManifest(manifestOf({ entries: [] })).success).toBe(false);

		const tooMany = Array.from({ length: 2001 }, (_unused, index) => ({
			source: `Term ${index}`,
			target: `Термин ${index}`,
		}));

		expect(validateBuiltinOverlayManifest(manifestOf({ entries: tooMany })).success).toBe(false);
	});

	it('rejects an entry without content', () => {
		expect(
			validateBuiltinOverlayManifest(manifestOf({ entries: [{ source: '   ', target: 'X' }] }))
				.success,
		).toBe(false);
	});

	it('rejects an unknown matching mode', () => {
		expect(
			validateBuiltinOverlayManifest(
				manifestOf({ entries: [{ source: 'Weiter', target: 'X', boundary: 'fuzzy' }] }),
			).success,
		).toBe(false);
	});

	it('rejects two entries a case-insensitive lookup cannot separate', () => {
		expect(
			validateBuiltinOverlayManifest(
				manifestOf({
					entries: [
						{ source: 'Weiter', target: 'A' },
						{ source: 'WEITER', target: 'B' },
					],
				}),
			).success,
		).toBe(false);
	});

	it('keeps entries that only differ through an explicit case rule', () => {
		const result = validateBuiltinOverlayManifest(
			manifestOf({
				entries: [
					{ source: 'Weiter', target: 'A' },
					{ source: 'WEITER', target: 'B', caseSensitive: true },
				],
			}),
		);

		expect(result.success).toBe(true);
	});
});

describe('builtinRulesOf', () => {
	it('produces ordinary rules marked as read-only content', () => {
		const result = validateBuiltinOverlayManifest(GERMAN_SET);

		if (!result.success) {
			throw new Error(result.error.message);
		}

		const rules = builtinRulesOf(result.data);

		expect(rules.map((rule) => rule.target)).toEqual(['Далее', 'Пожалуйста, далее.']);
		expect(rules.every((rule) => rule.origin === 'builtin' && rule.enabled)).toBe(true);
		expect(rules.map((rule) => rule.id)).toEqual([
			'test.de-ru.ui-phrases:0',
			'test.de-ru.ui-phrases:1',
		]);
		expect(Object.isFrozen(rules)).toBe(true);
		expect(Object.isFrozen(rules[0])).toBe(true);
	});
});

describe('loadBuiltinOverlays', () => {
	it('loads the sets that ship with the extension', () => {
		const outcome = loadBuiltinOverlays();

		expect(outcome.rejected).toEqual([]);
		expect(outcome.sets.map((set) => set.sourceLanguage)).toEqual(['en']);
		expect(outcome.sets[0]?.name).toBe('Glyphlet Surfing');
		expect(rulesOfSets(outcome.sets).length).toBe(outcome.sets[0]?.entryCount);
	});

	it('keeps a working set when another one is broken', () => {
		const outcome = loadBuiltinOverlays([manifestOf({ entries: [] }), GERMAN_SET]);

		expect(outcome.sets.map((set) => set.id)).toEqual(['test.de-ru.ui-phrases']);
		expect(outcome.rejected).toHaveLength(1);
		expect(outcome.rejected[0]?.message).toContain('at least one entry');
		expect(rulesOfSets(outcome.sets)).toHaveLength(2);
	});

	it('names a rejected set even when its identifier is unusable', () => {
		const outcome = loadBuiltinOverlays([{ id: 42 }]);

		expect(outcome.rejected[0]?.setId).toBe('unnamed set');
	});
});

// The whole point of the layer being generic: a pair the core has never heard of works as soon as a
// manifest for it exists, without a single change inside src/overlay.
describe('core independence from the language pair', () => {
	const outcome = loadBuiltinOverlays([GERMAN_SET]);
	const rules = rulesOfSets(outcome.sets);

	it('leaves a direction with no set untranslated rather than blocked', () => {
		const snapshot = composeSnapshot({ builtins: rules, userRules: [], revision: 1 });

		expect(selectEligibleRules(snapshot, { sourceLanguage: 'en', targetLanguage: 'ru' })).toEqual(
			[],
		);
	});

	it('applies a whole-segment German rule', () => {
		const snapshot = composeSnapshot({ builtins: rules, userRules: [], revision: 1 });
		const eligible = selectEligibleRules(snapshot, { sourceLanguage: 'de', targetLanguage: 'ru' });
		const matches = findMatches('Weiter', eligible).matches;
		const candidates = SENTENCE_SPANS_MAPPER.map({
			sourceText: 'Weiter',
			translatedText: 'Дальше',
			matches,
			sentences: sentenceRanges(['Weiter'], ['Дальше']),
			format: 'text',
		});
		const result = applyOverlay({
			sourceText: 'Weiter',
			translatedText: 'Дальше',
			matches,
			candidates,
		});

		expect(result.text).toBe('Далее');
		expect(result.appliedCount).toBe(1);
	});

	it('applies a German rule that fills one sentence of a segment', () => {
		const snapshot = composeSnapshot({ builtins: rules, userRules: [], revision: 1 });
		const eligible = selectEligibleRules(snapshot, { sourceLanguage: 'de', targetLanguage: 'ru' });
		const sourceText = 'Bitte weiter. Danke.';
		const translatedText = 'Идите дальше. Спасибо.';
		const matches = findMatches(sourceText, eligible).matches;
		const candidates = SENTENCE_SPANS_MAPPER.map({
			sourceText,
			translatedText,
			matches,
			sentences: sentenceRanges(['Bitte weiter.', ' Danke.'], ['Идите дальше.', ' Спасибо.']),
			format: 'text',
		});
		const result = applyOverlay({ sourceText, translatedText, matches, candidates });

		expect(result.text).toBe('Пожалуйста, далее. Спасибо.');
	});
});
