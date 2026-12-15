import { describe, expect, it } from 'vitest';

import {
	buildComparisonView,
	buildNormalizedView,
	foldRuleSource,
	normalizeRuleSource,
	originalRange,
} from './normalize';
import type { NormalizedView } from './normalize';

describe('buildNormalizedView', () => {
	it('collapses an inner whitespace run and keeps the bounds exact', () => {
		const view = viewOf('Hello   world');

		expect(view.text).toBe('Hello world');
		expect(view.starts).toEqual([0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12]);
		expect(view.ends).toEqual([1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13]);
	});

	it('trims leading and trailing whitespace', () => {
		const view = viewOf('\t Hi \n');

		expect(view.text).toBe('Hi');
		expect(view.starts).toEqual([2, 3]);
		expect(view.ends).toEqual([3, 4]);
	});

	it('lets a match span a collapsed run without losing the original characters', () => {
		const view = viewOf('ma  chine');

		expect(originalRange(view, 0, view.text.length)).toEqual({ start: 0, end: 9 });
	});

	it('composes a decomposed accented letter without splitting it', () => {
		const decomposed = 'cafe\u0301';
		const view = viewOf(decomposed);

		expect(view.text).toBe('caf\u00e9');
		expect(view.starts).toEqual([0, 1, 2, 3]);
		expect(view.ends).toEqual([1, 2, 3, 5]);
		expect(decomposed.slice(view.starts[0] ?? 0, view.ends[3])).toBe(decomposed);
	});

	it('maps composed and decomposed input onto the same comparison text', () => {
		expect(viewOf('caf\u00e9').text).toBe(viewOf('cafe\u0301').text);
	});

	it('keeps an astral character as two code units', () => {
		const view = viewOf('\u{1f600}ab');

		expect(view.starts).toEqual([0, 1, 2, 3]);
		expect(view.ends).toEqual([1, 2, 3, 4]);
	});

	it('normalizes Hangul jamo into a precomposed syllable', () => {
		const view = viewOf('\u1100\u1161');

		expect(view.text).toBe('\uac00');
		expect(originalRange(view, 0, 1)).toEqual({ start: 0, end: 2 });
	});

	it('agrees with whole-string NFC for every sample', () => {
		const samples = [
			'Skip',
			'View order history',
			'\u041f\u0440\u043e\u043f\u0443\u0441\u0442\u0438\u0442\u044c',
			'\u3053\u306e\u300c\u30b5\u30fc\u30d0\u30fc\u300d\u306f',
			'stra\u00dfe',
			'\u0130stanbul',
			'cafe\u0301 au lait',
			'a\u030a\u0301ngstrom',
			'\u{1f600}\u200d\u{1f4eb}',
			'  multiple   spaces\tand\nnewlines  ',
		];

		for (const sample of samples) {
			const view = viewOf(sample);

			expect(view.text, JSON.stringify(sample)).toBe(
				sample.trim().normalize('NFC').replace(/\s+/gu, ' '),
			);
			expect(view.starts.length).toBe(view.text.length);
			expect(view.ends.length).toBe(view.text.length);
			expect(view.starts.every(isNotDecreasing)).toBe(true);
			expect(view.ends.every(isNotDecreasing)).toBe(true);
			expect(view.ends[view.ends.length - 1] ?? 0).toBeLessThanOrEqual(sample.length);
		}
	});

	it('normalizes empty input and keeps a lone surrogate as one unit', () => {
		expect(buildNormalizedView('')).toEqual({ text: '', starts: [], ends: [] });

		const view = viewOf('\ud800lone');

		expect(view.text).toBe('\ud800lone');
		expect(view.starts[0]).toBe(0);
	});
});

describe('normalizeRuleSource', () => {
	it('trims, normalizes and collapses whitespace without touching punctuation', () => {
		expect(normalizeRuleSource('  Machine   learning  ')).toBe('Machine learning');
		expect(normalizeRuleSource('Saved successfully.')).toBe('Saved successfully.');
	});

	it('reduces whitespace-only input to an empty key', () => {
		expect(normalizeRuleSource(' \t ')).toBe('');
	});
});

describe('buildComparisonView', () => {
	it('returns the untouched view when case is significant', () => {
		expect(buildComparisonView(viewOf('Glyphlet'), false).text).toBe('Glyphlet');
	});

	it('folds case without depending on the system locale', () => {
		const view = viewOf('GLYPHLET Travel');
		const comparison = buildComparisonView(view, true);

		expect(comparison.text).toBe('glyphlet travel');
		expect(comparison.starts).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
	});

	it('keeps every view position reachable when folding expands a code unit', () => {
		const view = viewOf('\u0130stanbul');
		const comparison = buildComparisonView(view, true);

		expect(comparison.text.length).toBeGreaterThan(view.text.length);
		expect(new Set(comparison.starts).size).toBe(view.text.length);
		expect(comparison.ends.length).toBe(comparison.text.length);
	});

	it('folds a rule source with the same function used for the text', () => {
		expect(foldRuleSource('Travel', true)).toBe('travel');
		expect(foldRuleSource('Travel', false)).toBe('Travel');
	});
});

describe('originalRange', () => {
	it('returns null for an empty or out-of-domain span', () => {
		const view = viewOf('Skip');

		expect(originalRange(view, 0, 0)).toBeNull();
		expect(originalRange(view, 3, 1)).toBeNull();
		expect(originalRange(view, 0, 9)).toBeNull();
	});
});

function viewOf(value: string): NormalizedView {
	const view = buildNormalizedView(value);

	if (view === null) {
		throw new Error(`fixture must normalize: ${JSON.stringify(value)}`);
	}

	return view;
}

function isNotDecreasing(value: number, index: number, array: readonly number[]): boolean {
	return index === 0 || value >= (array[index - 1] ?? 0);
}
