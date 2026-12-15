import { describe, expect, it } from 'vitest';

import { builtinDigestOf, fingerprintOf } from './fingerprint';
import { createTestRule } from './testing';

describe('fingerprintOf', () => {
	it('ignores the order the rules arrive in', () => {
		const skip = createTestRule('a', 'Skip', 'X');
		const save = createTestRule('b', 'Save', 'Y');

		expect(fingerprintOf([skip, save], 3)).toBe(fingerprintOf([save, skip], 3));
	});

	it('changes when the rule set revision changes', () => {
		const rules = [createTestRule('a', 'Skip', 'X')];

		expect(fingerprintOf(rules, 3)).not.toBe(fingerprintOf(rules, 4));
	});

	it('changes when an outcome-relevant field changes', () => {
		const base = createTestRule('a', 'Skip', 'X');

		expect(fingerprintOf([base], 1)).not.toBe(fingerprintOf([createTestRule('a', 'Skip', 'Z')], 1));
		expect(fingerprintOf([base], 1)).not.toBe(
			fingerprintOf([createTestRule('a', 'Skip', 'Z', { caseSensitive: true })], 1),
		);
		expect(fingerprintOf([base], 1)).not.toBe(
			fingerprintOf([createTestRule('a', 'Skip', 'Z', { enabled: false })], 1),
		);
	});

	it('ignores bookkeeping fields that cannot change an outcome', () => {
		const base = createTestRule('a', 'Skip', 'X', { priority: 2 });
		const edited = createTestRule('b', 'Skip', 'X', {
			priority: 2,
			createdAt: 99,
			updatedAt: 12345,
		});

		expect(fingerprintOf([base], 1)).toBe(fingerprintOf([edited], 1));
	});

	it('stays stable for the same input', () => {
		const rules = [createTestRule('a', 'Skip', 'X'), createTestRule('b', 'Save', 'Y')];

		expect(fingerprintOf(rules, 7)).toBe(fingerprintOf(rules, 7));
		expect(fingerprintOf(rules, 7)).toHaveLength(16);
	});
});

describe('builtinDigestOf', () => {
	it('tracks built-in content only', () => {
		const builtin = createTestRule('b', 'Skip', 'X', { origin: 'builtin' });
		const first = [builtin, createTestRule('u', 'Save', 'Y', { origin: 'user' })];
		const second = [builtin, createTestRule('u2', 'Save', 'Z', { origin: 'user' })];

		expect(builtinDigestOf(first)).toBe(builtinDigestOf(second));
		expect(builtinDigestOf([builtin])).not.toBe(builtinDigestOf([]));
	});
});
