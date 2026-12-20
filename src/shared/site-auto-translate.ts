import { resolveSupportedLanguageTag } from '@/shared/languages';
import type { LanguagePair } from '@/shared/languages';

export type SiteAutoTranslatePreference = {
	sourceLanguage: string;
	targetLanguage: string;
};

// A null entry is an explicit opt-out: the user turned automatic translation
// off for that origin, so a later manual translation must not turn it back on.
export type SiteAutoTranslateSites = Record<string, SiteAutoTranslatePreference | null>;

export const SITE_AUTO_TRANSLATE_STORAGE_KEY = 'page:autoTranslateSites';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseSiteAutoTranslateSites(value: unknown): SiteAutoTranslateSites {
	const sites: SiteAutoTranslateSites = {};

	if (!isRecord(value)) {
		return sites;
	}

	for (const [origin, entry] of Object.entries(value)) {
		if (origin === '' || origin === '__proto__') {
			continue;
		}

		if (entry === null) {
			sites[origin] = null;
			continue;
		}

		if (
			!isRecord(entry) ||
			typeof entry.sourceLanguage !== 'string' ||
			entry.sourceLanguage === '' ||
			typeof entry.targetLanguage !== 'string' ||
			entry.targetLanguage === ''
		) {
			continue;
		}

		sites[origin] = {
			sourceLanguage: entry.sourceLanguage,
			targetLanguage: entry.targetLanguage,
		};
	}

	return sites;
}

// The remembered pair is reused only when the page resolves to the same source
// language: a page in another language on the same site stays original rather
// than being translated with a pair the user chose for a different language. A page
// that declares nothing or an unsupported language resolves through the default
// source, the same way the page controls resolve it.
export function resolveSiteAutoTranslatePair(input: {
	declaredLanguage: string | null;
	pairs: readonly LanguagePair[];
	preference: SiteAutoTranslatePreference | null;
	defaultSourceLanguage?: string | null;
}): LanguagePair | null {
	if (input.preference === null) {
		return null;
	}

	const sources = [...new Set(input.pairs.map((pair) => pair.sourceLanguage))];
	const defaultSourceLanguage = input.defaultSourceLanguage ?? null;
	const source =
		(input.declaredLanguage === null
			? null
			: resolveSupportedLanguageTag(input.declaredLanguage, sources)) ??
		(defaultSourceLanguage === null
			? null
			: resolveSupportedLanguageTag(defaultSourceLanguage, sources));

	if (source === null || source !== input.preference.sourceLanguage) {
		return null;
	}

	const targets = [
		...new Set(
			input.pairs
				.filter((pair) => pair.sourceLanguage === source)
				.map((pair) => pair.targetLanguage),
		),
	];
	const target = resolveSupportedLanguageTag(input.preference.targetLanguage, targets);

	if (target === null || target === source) {
		return null;
	}

	return { sourceLanguage: source, targetLanguage: target };
}
