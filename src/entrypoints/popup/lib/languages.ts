import type { SelectOption } from '@/shared/ui';

// TODO: Replace with the catalog language list provided by the background once
// the popup is wired to the messaging layer (issue #53).
const DEMO_LANGUAGE_CODES = [
	'af',
	'ar',
	'az',
	'be',
	'bg',
	'bn',
	'bs',
	'ca',
	'cs',
	'da',
	'de',
	'el',
	'en',
	'es',
	'et',
	'eu',
	'fa',
	'fi',
	'fr',
	'gl',
	'gu',
	'he',
	'hi',
	'hr',
	'hu',
	'id',
	'is',
	'it',
	'ja',
	'kn',
	'ko',
	'lt',
	'lv',
	'ml',
	'mr',
	'ms',
	'nb',
	'nl',
	'pl',
	'pt',
	'ro',
	'ru',
	'sk',
	'sl',
	'sq',
	'sr',
	'sv',
	'ta',
	'te',
	'th',
	'tl',
	'tr',
	'ug',
	'uk',
	'ur',
	'vi',
	'zh-hans',
	'zh-hant',
];

const displayNames = new Intl.DisplayNames(['en'], { type: 'language' });

export function buildLanguageOptions(codes: readonly string[]): SelectOption[] {
	return codes
		.map((code) => ({ value: code, label: displayNames.of(code) ?? code }))
		.sort((a, b) => a.label.localeCompare(b.label));
}

export function listDemoLanguageOptions(): SelectOption[] {
	return buildLanguageOptions(DEMO_LANGUAGE_CODES);
}
