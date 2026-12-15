import { describe, expect, it } from 'vitest';

import { findMatches } from './matcher';
import { createTestRule } from './testing';
import type { OverlayMatch, OverlayRule } from './types';

function matchesOf(text: string, rules: readonly OverlayRule[]): readonly OverlayMatch[] {
	const result = findMatches(text, rules);

	expect(result.truncated).toBe(false);

	return result.matches;
}

function selected(matches: readonly OverlayMatch[]): OverlayMatch[] {
	return matches.filter((match) => match.selected);
}

describe('findMatches', () => {
	it('finds nothing without rules', () => {
		expect(matchesOf('Skip', [])).toEqual([]);
	});

	it('prefers the longest phrase at the same position and discards the shorter one', () => {
		const matches = matchesOf('machine learning models', [
			createTestRule('short', 'machine', 'M'),
			createTestRule('long', 'machine learning', 'L'),
		]);

		expect(selected(matches).map((match) => match.rule.id)).toEqual(['long']);
		expect(matches.find((match) => match.rule.id === 'short')?.conflict).toBe('overlapping');
	});

	it('discards a shorter term that starts inside an already selected phrase', () => {
		const matches = matchesOf('machine learning model', [
			createTestRule('long', 'machine learning', 'L'),
			createTestRule('short', 'learning', 'S'),
		]);

		expect(selected(matches).map((match) => match.rule.id)).toEqual(['long']);
		expect(matches.find((match) => match.rule.id === 'short')?.conflict).toBe('overlapping');
	});

	it('keeps a term that starts after the selected span ends', () => {
		const matches = matchesOf('learning machine learning', [
			createTestRule('long', 'machine learning', 'L'),
			createTestRule('short', 'learning', 'S'),
		]);

		expect(selected(matches).map((match) => match.rule.id)).toEqual(['short', 'long']);
		expect(matches.find((match) => match.rule.id === 'short')?.conflict).toBeNull();
	});

	it('lets a user rule override a built-in with the same source', () => {
		const matches = matchesOf('Skip', [
			createTestRule('builtin', 'Skip', 'B', { origin: 'builtin' }),
			createTestRule('user', 'Skip', 'U', { origin: 'user' }),
		]);

		expect(selected(matches).map((match) => match.rule.id)).toEqual(['user']);
		expect(matches.find((match) => match.rule.id === 'builtin')?.conflict).toBe('same_span');
	});

	it('breaks an equal-length tie by entry priority and then by id', () => {
		const matches = matchesOf('Skip', [
			createTestRule('a-low', 'Skip', '1', { priority: 1 }),
			createTestRule('b-high', 'Skip', '2', { priority: 5 }),
		]);

		expect(selected(matches).map((match) => match.rule.id)).toEqual(['b-high']);
	});

	it('matches case-insensitively by default', () => {
		const matches = matchesOf('the SKIP button', [createTestRule('r', 'skip', 'X')]);

		expect(selected(matches).map((match) => match.rule.normalizedSource)).toEqual(['skip']);
	});

	it('requires an exact case match for a case-sensitive rule', () => {
		const rules = [createTestRule('r', 'Glyphlet', 'G', { caseSensitive: true })];

		expect(selected(matchesOf('the glyphlet app', rules))).toEqual([]);
		expect(selected(matchesOf('the Glyphlet app', rules))).toHaveLength(1);
	});

	it('keeps phrase matching independent of the amount of whitespace', () => {
		expect(
			selected(matchesOf('machine    learning', [createTestRule('r', 'Machine learning', 'X')])),
		).toHaveLength(1);
	});

	it('reports offsets in the original text rather than in the comparison view', () => {
		const [match] = selected(matchesOf('Hi  there', [createTestRule('r', 'there', 'X')]));

		expect(match?.start).toBe(4);
		expect(match?.end).toBe(9);
		expect('Hi  there'.slice(match?.start ?? 0, match?.end ?? 0)).toBe('there');
	});

	it('marks a rule that spans the whole segment', () => {
		const [match] = selected(matchesOf('  Skip  ', [createTestRule('r', 'Skip', 'X')]));

		expect(match?.coversWholeSegment).toBe(true);
	});

	it('does not match a whole term inside a larger word', () => {
		const rules = [createTestRule('r', 'art', 'X')];

		expect(selected(matchesOf('my heart', rules))).toEqual([]);
		expect(selected(matchesOf('my art piece', rules))).toHaveLength(1);
	});

	it('matches inside a token only in substring mode', () => {
		const rules = [createTestRule('r', 'art', 'X', { boundary: 'substring' })];
		const [match] = selected(matchesOf('my heart', rules));

		expect(match?.rule.source).toBe('art');
		expect('my heart'.slice(match?.start ?? 0, match?.end ?? 0)).toBe('art');
	});

	it('treats an underscore as part of a word', () => {
		expect(selected(matchesOf('under_score', [createTestRule('r', 'score', 'X')]))).toEqual([]);
		expect(
			selected(
				matchesOf('under_score', [createTestRule('r', 'score', 'X', { boundary: 'substring' })]),
			),
		).toHaveLength(1);
	});

	it('does not require ASCII spaces around a term in a non-Latin script', () => {
		const rules = [createTestRule('r', '\u30b5\u30fc\u30d0\u30fc', 'X')];

		expect(
			selected(matchesOf('\u3053\u306e\u300c\u30b5\u30fc\u30d0\u30fc\u300d\u306f', rules)),
		).toHaveLength(1);
	});

	it('finds a decomposed source against composed text', () => {
		const rules = [createTestRule('r', 'caf\u00e9', 'X')];

		expect(selected(matchesOf('cafe\u0301 au lait', rules))).toHaveLength(1);
	});

	it('keeps a match that ends on a composed character whole in the original text', () => {
		const text = 'un cafe\u0301 au lait';
		const [match] = selected(matchesOf(text, [createTestRule('r', 'caf\u00e9', 'X')]));

		expect(text.slice(match?.start ?? 0, match?.end ?? 0)).toBe('cafe\u0301');
	});

	it('skips a rule whose normalized source is empty', () => {
		expect(matchesOf('Skip', [createTestRule('r', '   ', 'X')])).toEqual([]);
	});

	it('gives up on an unbounded scan instead of spending the translation queue', () => {
		const result = findMatches('a'.repeat(5000), [
			createTestRule('r', 'a', 'X', { boundary: 'substring' }),
		]);

		expect(result.truncated).toBe(true);
		expect(result.matches).toEqual([]);
	});
});
