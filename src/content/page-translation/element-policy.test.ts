import { describe, expect, it } from 'vitest';

import {
	BLOCK_ELEMENTS,
	BLOCK_LEVEL_DISPLAYS,
	EXCLUDED_ELEMENTS,
	INLINE_ALLOWLIST,
	TRANSPARENT_ELEMENTS,
	whitespaceModeFor,
} from './element-policy';

describe('element policy tables', () => {
	it('keeps the inline allowlist identical to the security.md §4.2 sanitizer list', () => {
		expect([...INLINE_ALLOWLIST].sort()).toEqual(
			[
				'a',
				'abbr',
				'b',
				'cite',
				'del',
				'em',
				'i',
				'ins',
				'mark',
				'q',
				'small',
				'span',
				'strong',
				'sub',
				'sup',
				'time',
				'u',
			].sort(),
		);
	});

	it('does not intersect the allowlist with exclusions or block boundaries', () => {
		for (const tag of INLINE_ALLOWLIST) {
			expect(EXCLUDED_ELEMENTS.has(tag), `allowlist tag "${tag}" must not be excluded`).toBe(false);
			expect(BLOCK_ELEMENTS.has(tag), `allowlist tag "${tag}" must not be a block boundary`).toBe(
				false,
			);
			expect(TRANSPARENT_ELEMENTS.has(tag), `allowlist tag "${tag}" must not be transparent`).toBe(
				false,
			);
		}
	});

	it('keeps transparent metadata elements out of every other table', () => {
		for (const tag of TRANSPARENT_ELEMENTS) {
			expect(EXCLUDED_ELEMENTS.has(tag), `"${tag}" must not be a run boundary`).toBe(false);
			expect(BLOCK_ELEMENTS.has(tag), `"${tag}" must not be a block boundary`).toBe(false);
		}
	});

	it('does not intersect block boundaries with exclusions', () => {
		for (const tag of BLOCK_ELEMENTS) {
			expect(EXCLUDED_ELEMENTS.has(tag), `block tag "${tag}" must not be excluded`).toBe(false);
		}
	});

	it('uses lowercase tag names in every table', () => {
		for (const tag of [
			...INLINE_ALLOWLIST,
			...EXCLUDED_ELEMENTS,
			...TRANSPARENT_ELEMENTS,
			...BLOCK_ELEMENTS,
			...BLOCK_LEVEL_DISPLAYS,
		]) {
			expect(tag).toBe(tag.toLowerCase());
		}
	});

	it('maps computed white-space values to normalization modes', () => {
		expect(whitespaceModeFor('normal')).toBe('collapse');
		expect(whitespaceModeFor('nowrap')).toBe('collapse');
		expect(whitespaceModeFor('unknown-value')).toBe('collapse');

		expect(whitespaceModeFor('pre-line')).toBe('collapse-keep-newlines');

		expect(whitespaceModeFor('pre')).toBe('preserve');
		expect(whitespaceModeFor('pre-wrap')).toBe('preserve');
		expect(whitespaceModeFor('break-spaces')).toBe('preserve');
	});
});
