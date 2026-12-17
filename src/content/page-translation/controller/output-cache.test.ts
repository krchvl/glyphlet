import { describe, expect, it } from 'vitest';

import { createOutputCache } from './output-cache';

function key(payload: string, overrides: Record<string, string> = {}) {
	return {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		format: 'text',
		dictionaryFingerprint: 'none',
		payload,
		...overrides,
	} as const;
}

describe('createOutputCache', () => {
	it('returns stored entries and refreshes recency on hit', () => {
		const cache = createOutputCache();

		cache.set(key('Hello'), { translatedText: 'Hola', routeModelIds: ['en-es'] });

		expect(cache.get(key('Hello'))).toEqual({
			translatedText: 'Hola',
			routeModelIds: ['en-es'],
		});
		expect(cache.size()).toBe(1);
	});

	it('distinguishes entries by language pair, format, dictionary version and payload', () => {
		const cache = createOutputCache();

		cache.set(key('Hola'), { translatedText: 'A', routeModelIds: [] });
		cache.set(key('Hola', { targetLanguage: 'de' }), { translatedText: 'B', routeModelIds: [] });
		cache.set(key('Hola', { format: 'html' }), { translatedText: 'C', routeModelIds: [] });
		cache.set(key('Hola', { dictionaryFingerprint: 'a1b2c3d4e5f60718' }), {
			translatedText: 'D',
			routeModelIds: [],
		});

		expect(cache.get(key('Hola'))?.translatedText).toBe('A');
		expect(cache.get(key('Hola', { targetLanguage: 'de' }))?.translatedText).toBe('B');
		expect(cache.get(key('Hola', { format: 'html' }))?.translatedText).toBe('C');
		expect(
			cache.get(key('Hola', { dictionaryFingerprint: 'a1b2c3d4e5f60718' }))?.translatedText,
		).toBe('D');
	});

	it('evicts the least recently used entry beyond the entry limit', () => {
		const cache = createOutputCache({ maxEntries: 2 });

		cache.set(key('one'), { translatedText: '1', routeModelIds: [] });
		cache.set(key('two'), { translatedText: '2', routeModelIds: [] });
		cache.get(key('one'));
		cache.set(key('three'), { translatedText: '3', routeModelIds: [] });

		expect(cache.get(key('one'))).toBeDefined();
		expect(cache.get(key('two'))).toBeUndefined();
		expect(cache.get(key('three'))).toBeDefined();
	});

	it('evicts entries beyond the total character budget', () => {
		const cache = createOutputCache({ maxTotalChars: 30 });

		cache.set(key('a'), { translatedText: 'x'.repeat(6), routeModelIds: [] });
		cache.set(key('b'), { translatedText: 'y'.repeat(6), routeModelIds: [] });

		expect(cache.get(key('a'))).toBeUndefined();
		expect(cache.get(key('b'))).toBeDefined();
		expect(cache.totalChars()).toBe(23);
	});

	it('counts the stored key payload against the character budget', () => {
		const cache = createOutputCache({ maxTotalChars: 20 });

		// The key carries the full source payload: a short translation of a long
		// source exceeds the budget on its own and is not retained.
		cache.set(key('Z'.repeat(30)), { translatedText: 'ok', routeModelIds: [] });

		expect(cache.size()).toBe(0);
		expect(cache.get(key('Z'.repeat(30)))).toBeUndefined();
	});

	it('replaces an existing entry without double counting', () => {
		const cache = createOutputCache();

		cache.set(key('a'), { translatedText: 'xxxxx', routeModelIds: [] });
		cache.set(key('a'), { translatedText: 'yy', routeModelIds: [] });

		expect(cache.size()).toBe(1);
		expect(cache.totalChars()).toBe(19);
		expect(cache.get(key('a'))?.translatedText).toBe('yy');
	});

	it('keeps warm entries when a new entry cannot fit the entire budget', () => {
		const cache = createOutputCache({ maxTotalChars: 50 });

		cache.set(key('a'), { translatedText: 'one', routeModelIds: [] });
		cache.set(key('b'), { translatedText: 'two', routeModelIds: [] });
		const warmChars = cache.totalChars();

		cache.set(key('oversized'), { translatedText: 'x'.repeat(50), routeModelIds: [] });

		expect(cache.get(key('a'))?.translatedText).toBe('one');
		expect(cache.get(key('b'))?.translatedText).toBe('two');
		expect(cache.get(key('oversized'))).toBeUndefined();
		expect(cache.size()).toBe(2);
		expect(cache.totalChars()).toBe(warmChars);
	});

	it('keeps a cached answer when its replacement cannot fit the budget', () => {
		const cache = createOutputCache({ maxTotalChars: 30 });

		cache.set(key('a'), { translatedText: 'one', routeModelIds: [] });
		const warmChars = cache.totalChars();

		cache.set(key('a'), { translatedText: 'x'.repeat(30), routeModelIds: [] });

		expect(cache.get(key('a'))?.translatedText).toBe('one');
		expect(cache.size()).toBe(1);
		expect(cache.totalChars()).toBe(warmChars);
	});

	it('clears all entries and the character budget', () => {
		const cache = createOutputCache();

		cache.set(key('a'), { translatedText: 'xxxxx', routeModelIds: [] });
		cache.clear();

		expect(cache.size()).toBe(0);
		expect(cache.totalChars()).toBe(0);
		expect(cache.get(key('a'))).toBeUndefined();
	});
});
