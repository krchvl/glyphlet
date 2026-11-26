import { describe, expect, it } from 'vitest';

import { composeSnapshot, EMPTY_SNAPSHOT } from './snapshot';
import { ruleKey } from './selector';
import { createTestRule } from './testing';

const builtinSkip = createTestRule('b-skip', 'Skip', 'Пропустить', { origin: 'builtin' });
const builtinSave = createTestRule('b-save', 'Save', 'Сохранить', { origin: 'builtin' });
const userSkip = createTestRule('u-skip', 'Skip', 'Пропустить шаги', { origin: 'user' });

describe('composeSnapshot', () => {
	it('lets a user rule replace the built-in with the same directional key', () => {
		const snapshot = composeSnapshot({
			builtins: [builtinSkip],
			userRules: [userSkip],
			revision: 4,
		});

		expect(snapshot.rules.map((rule) => rule.target)).toEqual(['Пропустить шаги']);
		expect(snapshot.revision).toBe(4);
	});

	it('leaves the built-in record untouched so an override can be removed', () => {
		const builtins = [builtinSkip, builtinSave];

		composeSnapshot({ builtins, userRules: [userSkip], revision: 1 });

		expect(builtins.map((rule) => rule.id)).toEqual(['b-skip', 'b-save']);
	});

	it('reveals the built-in again once the user rule is gone', () => {
		const overridden = composeSnapshot({
			builtins: [builtinSkip],
			userRules: [userSkip],
			revision: 1,
		});
		const reverted = composeSnapshot({ builtins: [builtinSkip], userRules: [], revision: 2 });

		expect(overridden.rules.some((rule) => rule.origin === 'builtin')).toBe(false);
		expect(reverted.rules.map((rule) => rule.id)).toEqual(['b-skip']);
		expect(reverted.fingerprint).not.toBe(overridden.fingerprint);
	});

	it('reveals the built-in again once a switched-off override stops claiming it', () => {
		const disabled = createTestRule('u-skip', 'Skip', 'Пропустить шаги', {
			origin: 'user',
			enabled: false,
		});
		const snapshot = composeSnapshot({
			builtins: [builtinSkip],
			userRules: [disabled],
			revision: 2,
		});

		expect(snapshot.rules.map((rule) => rule.id)).toEqual(['b-skip']);
	});

	it('keeps a switched-off rule that overrides nothing, inert but visible', () => {
		const disabled = createTestRule('u-later', 'Later', 'Позже', { enabled: false });
		const snapshot = composeSnapshot({
			builtins: [builtinSkip],
			userRules: [disabled],
			revision: 1,
		});

		expect(snapshot.rules.map((rule) => rule.id)).toEqual(['u-later', 'b-skip']);
		expect(snapshot.rules.every((rule) => Object.isFrozen(rule))).toBe(true);
	});

	it('keeps rules that cover different source phrases', () => {
		const snapshot = composeSnapshot({
			builtins: [builtinSkip, builtinSave],
			userRules: [userSkip],
			revision: 1,
		});

		expect(snapshot.rules.map((rule) => ruleKey(rule)).sort()).toEqual(
			[ruleKey(builtinSave), ruleKey(userSkip)].sort(),
		);
	});

	it('orders rules independently of the input order', () => {
		const first = composeSnapshot({
			builtins: [builtinSkip, builtinSave],
			userRules: [userSkip],
			revision: 9,
		});
		const second = composeSnapshot({
			builtins: [builtinSave, builtinSkip],
			userRules: [userSkip],
			revision: 9,
		});

		expect(second.rules).toEqual(first.rules);
		expect(second.fingerprint).toBe(first.fingerprint);
	});

	it('freezes the snapshot it hands out', () => {
		const snapshot = composeSnapshot({ builtins: [builtinSkip], userRules: [], revision: 1 });

		expect(Object.isFrozen(snapshot)).toBe(true);
		expect(Object.isFrozen(snapshot.rules)).toBe(true);
	});
});

describe('EMPTY_SNAPSHOT', () => {
	it('carries no rules, so both overlay branches stay inactive', () => {
		expect(EMPTY_SNAPSHOT.rules).toHaveLength(0);
		expect(EMPTY_SNAPSHOT.revision).toBe(0);
		expect(EMPTY_SNAPSHOT.fingerprint).toBe('none');
		expect(Object.isFrozen(EMPTY_SNAPSHOT)).toBe(true);
	});
});
