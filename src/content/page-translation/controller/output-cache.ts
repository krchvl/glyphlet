import type { TranslationInputFormat } from '@/shared/messaging';

export type OutputCacheEntry = {
	readonly translatedText: string;
	// The route the background actually used. It is metadata only: the cache key
	// is built from the request inputs because the resolved route is unknown to
	// the content script until the response arrives (page-translation.md §12.5).
	readonly routeModelIds: readonly string[];
};

export type OutputCacheOptions = {
	maxEntries?: number;
	maxTotalChars?: number;
};

export type OutputCache = {
	get: (key: OutputCacheKey) => OutputCacheEntry | undefined;
	set: (key: OutputCacheKey, entry: OutputCacheEntry) => void;
	clear: () => void;
	size: () => number;
	totalChars: () => number;
};

export type OutputCacheKey = {
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
	readonly format: TranslationInputFormat;
	// The serialized segment payload. It is already the canonical text form
	// produced by the segment serializer (page-translation.md §2.5), so no
	// additional normalization layer is applied here.
	readonly payload: string;
};

const DEFAULT_MAX_ENTRIES = 100;
const DEFAULT_MAX_TOTAL_CHARS = 100_000;

export function createOutputCache(options: OutputCacheOptions = {}): OutputCache {
	const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
	const maxTotalChars = options.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;

	const entries = new Map<string, OutputCacheEntry>();
	let totalChars = 0;

	function keyOf(key: OutputCacheKey): string {
		return [key.sourceLanguage, key.targetLanguage, key.format, key.payload].join('\u0000');
	}

	function get(cacheKey: OutputCacheKey): OutputCacheEntry | undefined {
		const cacheKeyString = keyOf(cacheKey);
		const entry = entries.get(cacheKeyString);

		if (!entry) {
			return undefined;
		}

		entries.delete(cacheKeyString);
		entries.set(cacheKeyString, entry);

		return entry;
	}

	function set(cacheKey: OutputCacheKey, entry: OutputCacheEntry): void {
		const cacheKeyString = keyOf(cacheKey);
		const existing = entries.get(cacheKeyString);

		if (existing) {
			totalChars -= existing.translatedText.length;
			entries.delete(cacheKeyString);
		}

		entries.set(cacheKeyString, entry);
		totalChars += entry.translatedText.length;
		evictOverflow();
	}

	function evictOverflow(): void {
		while (entries.size > maxEntries || totalChars > maxTotalChars) {
			const oldest = entries.keys().next().value;

			if (oldest === undefined) {
				return;
			}

			const entry = entries.get(oldest);

			if (entry) {
				totalChars -= entry.translatedText.length;
			}

			entries.delete(oldest);
		}
	}

	function clear(): void {
		entries.clear();
		totalChars = 0;
	}

	return {
		get,
		set,
		clear,
		size: () => entries.size,
		totalChars: () => totalChars,
	};
}
