import type { Locale } from './i18n/types';

// Written by the background when the extension is installed and cleared when the
// first-run flow finishes. The popup reads it, so a user who closes the popup
// before answering is offered the flow again next time.
export const ONBOARDING_PENDING_STORAGE_KEY = 'settings:onboardingPending';

// The languages a first run may preinstall: each one ships as an interface locale
// and has catalog models in both directions against English.
export const STARTER_PACK_LANGUAGES = ['de', 'es', 'fr', 'it', 'ru', 'zh-hans', 'zh-hant'] as const;

export type StarterPackLanguage = (typeof STARTER_PACK_LANGUAGES)[number];

// The interface locale `zh-CN` maps to the `zh-hans` models: the interface
// language picks the script variant, not the region.
const INTERFACE_LOCALE_STARTERS: Partial<Record<Locale, StarterPackLanguage>> = {
	de: 'de',
	es: 'es',
	fr: 'fr',
	it: 'it',
	ru: 'ru',
	'zh-CN': 'zh-hans',
};

export function starterLanguageForLocale(locale: Locale): StarterPackLanguage | null {
	return INTERFACE_LOCALE_STARTERS[locale] ?? null;
}

export function starterPackPairs(language: StarterPackLanguage): {
	sourceLanguage: string;
	targetLanguage: string;
}[] {
	return [
		{ sourceLanguage: 'en', targetLanguage: language },
		{ sourceLanguage: language, targetLanguage: 'en' },
	];
}
