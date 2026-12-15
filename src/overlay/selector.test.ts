import { describe, expect, it } from 'vitest';

import { pairKey, ruleKey, selectEligibleRules } from './selector';
import { composeSnapshot } from './snapshot';
import { createTestRule } from './testing';
import type { OverlayRule } from './types';

function snapshotOf(rules: readonly OverlayRule[]) {
	return composeSnapshot({ builtins: rules, userRules: [], revision: 1 });
}

describe('selectEligibleRules', () => {
	it('keeps only the rules of the resolved pair', () => {
		const rules = [
			createTestRule('en-ru', 'Skip', 'A'),
			createTestRule('ru-en', 'Skip', 'B', { sourceLanguage: 'ru', targetLanguage: 'en' }),
			createTestRule('en-de', 'Skip', 'C', { targetLanguage: 'de' }),
		];

		expect(
			selectEligibleRules(snapshotOf(rules), { sourceLanguage: 'en', targetLanguage: 'ru' }).map(
				(rule) => rule.id,
			),
		).toEqual(['en-ru']);
	});

	it('skips a disabled rule without hiding the rest', () => {
		const rules = [
			createTestRule('off', 'Skip', 'A', { enabled: false }),
			createTestRule('on', 'Save', 'B'),
		];

		expect(
			selectEligibleRules(snapshotOf(rules), { sourceLanguage: 'en', targetLanguage: 'ru' }).map(
				(rule) => rule.id,
			),
		).toEqual(['on']);
	});

	it('does not treat a regional variant as the bare catalog tag', () => {
		const rules = [createTestRule('en-us', 'Skip', 'A', { sourceLanguage: 'en-US' })];

		expect(
			selectEligibleRules(snapshotOf(rules), { sourceLanguage: 'en', targetLanguage: 'ru' }),
		).toEqual([]);
	});

	it('returns nothing for a pair with no rules', () => {
		expect(
			selectEligibleRules(snapshotOf([createTestRule('en-ru', 'Skip', 'A')]), {
				sourceLanguage: 'de',
				targetLanguage: 'ru',
			}),
		).toEqual([]);
	});
});

describe('ruleKey', () => {
	it('groups an override with the built-in it replaces', () => {
		const builtin = createTestRule('b', '  Skip ', 'A', { origin: 'builtin' });
		const user = createTestRule('u', 'Skip', 'B', { origin: 'user' });

		expect(ruleKey(user)).toBe(ruleKey(builtin));
	});

	it('separates directions that share a source phrase', () => {
		const forward = createTestRule('a', 'Skip', 'A');
		const backward = createTestRule('b', 'Skip', 'B', {
			sourceLanguage: 'ru',
			targetLanguage: 'en',
		});

		expect(ruleKey(forward)).not.toBe(ruleKey(backward));
	});
});

describe('pairKey', () => {
	it('is distinct per direction', () => {
		expect(pairKey({ sourceLanguage: 'en', targetLanguage: 'ru' })).not.toBe(
			pairKey({ sourceLanguage: 'ru', targetLanguage: 'en' }),
		);
	});
});
