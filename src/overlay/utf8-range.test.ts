import { describe, expect, it } from 'vitest';

import { createUtf8OffsetMap, utf16RangeForByteRange } from './utf8-range';

describe('createUtf8OffsetMap', () => {
	it('maps an ASCII string one to one', () => {
		const map = createUtf8OffsetMap('Skip');

		expect(map.byteLength).toBe(4);
		expect(map.utf16Index(0)).toBe(0);
		expect(map.utf16Index(4)).toBe(4);
	});

	it('maps a two byte sequence from its lead byte only', () => {
		const map = createUtf8OffsetMap('\u041f\u0440');

		expect(map.byteLength).toBe(4);
		expect(map.utf16Index(2)).toBe(1);
		expect(map.utf16Index(1)).toBeNull();
	});

	it('maps a three byte sequence from its lead byte only', () => {
		const map = createUtf8OffsetMap('\u8bed\u8a00');

		expect(map.byteLength).toBe(6);
		expect(map.utf16Index(3)).toBe(1);
		expect(map.utf16Index(4)).toBeNull();
	});

	it('maps an astral character to two code units', () => {
		const map = createUtf8OffsetMap('\u{1f600}');

		expect(map.byteLength).toBe(4);
		expect(map.utf16Index(4)).toBe(2);
		expect(map.utf16Index(2)).toBeNull();
	});

	it('rejects offsets outside the encoded length', () => {
		const map = createUtf8OffsetMap('abc');

		expect(map.utf16Index(-1)).toBeNull();
		expect(map.utf16Index(4)).toBeNull();
		expect(map.utf16Index(1.5)).toBeNull();
	});
});

describe('utf16RangeForByteRange', () => {
	it('converts a whole-string range', () => {
		const text = 'a\u{1f600}b';
		const map = createUtf8OffsetMap(text);

		expect(utf16RangeForByteRange(map, 0, map.byteLength)).toEqual({
			start: 0,
			end: text.length,
		});
	});

	it('converts a range that begins and ends on character boundaries', () => {
		const text = 'a\u{1f600}b';
		const map = createUtf8OffsetMap(text);

		expect(utf16RangeForByteRange(map, 1, 5)).toEqual({ start: 1, end: 3 });
		expect(text.slice(1, 3)).toBe('\u{1f600}');
	});

	it('refuses a range whose bound falls inside a sequence', () => {
		const map = createUtf8OffsetMap('\u041f\u0440');

		expect(utf16RangeForByteRange(map, 1, 4)).toBeNull();
	});

	it('refuses an inverted range', () => {
		const map = createUtf8OffsetMap('abc');

		expect(utf16RangeForByteRange(map, 3, 1)).toBeNull();
	});

	it('accepts an empty range', () => {
		const map = createUtf8OffsetMap('abc');

		expect(utf16RangeForByteRange(map, 2, 2)).toEqual({ start: 2, end: 2 });
	});
});
