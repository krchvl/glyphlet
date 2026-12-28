import { SUPPORTED_LOCALES, SYSTEM_INTERFACE_LANGUAGE } from './i18n/types';
import type { InterfaceLanguagePreference } from './i18n/types';

export const THEME_STORAGE_KEY = 'settings:theme';

export const INTERFACE_LANGUAGE_STORAGE_KEY = 'settings:interfaceLanguage';

const INTERFACE_LANGUAGE_PREFERENCES = [SYSTEM_INTERFACE_LANGUAGE, ...SUPPORTED_LOCALES] as const;

export function parseInterfaceLanguagePreference(value: unknown): InterfaceLanguagePreference {
	return typeof value === 'string' &&
		(INTERFACE_LANGUAGE_PREFERENCES as readonly string[]).includes(value)
		? (value as InterfaceLanguagePreference)
		: SYSTEM_INTERFACE_LANGUAGE;
}

export const DEFAULT_TARGET_LANGUAGE_STORAGE_KEY = 'settings:defaultTargetLanguage';

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export type ResolvedTheme = 'light' | 'dark';

export function parseThemePreference(value: unknown): ThemePreference {
	return typeof value === 'string' && (THEME_PREFERENCES as readonly string[]).includes(value)
		? (value as ThemePreference)
		: 'system';
}

export const DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY = 'settings:defaultSourceLanguage';

export type DefaultLanguages = {
	sourceLanguage: string | null;
	targetLanguage: string | null;
};

export function parseDefaultTargetLanguage(value: unknown): string | null {
	return typeof value === 'string' && value.length > 0 ? value : null;
}

export const parseDefaultSourceLanguage = parseDefaultTargetLanguage;

export function resolveThemePreference(
	preference: ThemePreference,
	prefersDark: boolean,
): ResolvedTheme {
	if (preference === 'system') {
		return prefersDark ? 'dark' : 'light';
	}

	return preference;
}
