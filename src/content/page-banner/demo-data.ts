import type { LanguageOption } from '@/shared/languages';

export const DEMO_DETECTED_LANGUAGE = 'en';
export const DEMO_USER_LANGUAGE = 'ru';

export const DEMO_DETECTED_LANGUAGES: LanguageOption[] = [
	{ value: 'en', label: 'English' },
	{ value: 'de', label: 'German' },
	{ value: 'es', label: 'Spanish' },
	{ value: 'fr', label: 'French' },
	{ value: 'pt-BR', label: 'Brazilian Portuguese' },
	{ value: 'ru', label: 'Russian' },
];

export const DEMO_USER_LANGUAGES: LanguageOption[] = [
	{ value: 'ru', label: 'Russian' },
	{ value: 'de', label: 'German' },
	{ value: 'es', label: 'Spanish' },
	{ value: 'zh-Hant-HK', label: 'Simplified Chinese (Hong Kong)' },
];

export const DEMO_RECENT_DETECTED_LANGUAGES = ['en', 'pt-BR', 'es', 'fr'];
export const DEMO_RECENT_USER_LANGUAGES = ['ru', 'de', 'es', 'zh-Hant-HK'];
