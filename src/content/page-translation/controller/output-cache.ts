import type { TranslationInputFormat } from '@/shared/messaging';

export type OutputCacheEntry = {
	readonly translatedText: string;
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
	// The active dictionary version: an output produced under one rule set is a different answer
	// from the same request under another one, so the two must not share a cache slot.
	readonly dictionaryFingerprint: string;
	readonly payload: string;
};

const DEFAULT_MAX_ENTRIES = 100;
const DEFAULT_MAX_TOTAL_CHARS = 100_000;

export function createOutputCache(options: OutputCacheOptions = {}): OutputCache {
	const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
	const maxTotalChars = options.maxTotalChars ?? DEFAULT_MAX_TOTAL_CHARS;

	const entries = new Map<string, { entry: OutputCacheEntry; cost: number }>();
	let totalChars = 0;

	function keyOf(key: OutputCacheKey): string {
		return [
			key.sourceLanguage,
			key.targetLanguage,
			key.format,
			key.dictionaryFingerprint,
			key.payload,
		].join('\u0000');
	}

	function get(cacheKey: OutputCacheKey): OutputCacheEntry | undefined {
		const cacheKeyString = keyOf(cacheKey);
		const record = entries.get(cacheKeyString);

		if (!record) {
			return undefined;
		}

		entries.delete(cacheKeyString);
		entries.set(cacheKeyString, record);

		return record.entry;
	}

	function set(cacheKey: OutputCacheKey, entry: OutputCacheEntry): void {
		const cacheKeyString = keyOf(cacheKey);
		// The budget bounds the strings the cache actually holds: the stored key
		// carries the source payload, so it counts against the limit together
		// with the translation.
		const cost = cacheKeyString.length + entry.translatedText.length;
		if (cost > maxTotalChars) {
			return;
		}

		const existing = entries.get(cacheKeyString);

		if (existing) {
			totalChars -= existing.cost;
			entries.delete(cacheKeyString);
		}

		entries.set(cacheKeyString, { entry, cost });
		totalChars += cost;
		evictOverflow();
	}

	function evictOverflow(): void {
		while (entries.size > maxEntries || totalChars > maxTotalChars) {
			const oldest = entries.keys().next().value;

			if (oldest === undefined) {
				return;
			}

			const record = entries.get(oldest);

			if (record) {
				totalChars -= record.cost;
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
