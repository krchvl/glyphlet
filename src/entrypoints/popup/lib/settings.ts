import {
	DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY,
	DEFAULT_TARGET_LANGUAGE_STORAGE_KEY,
	INTERFACE_LANGUAGE_STORAGE_KEY,
	THEME_STORAGE_KEY,
	parseDefaultSourceLanguage,
	parseDefaultTargetLanguage,
	parseInterfaceLanguagePreference,
	parseThemePreference,
	resolveThemePreference,
} from '@/shared/settings';
import type { ThemePreference } from '@/shared/settings';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';

export type { ThemePreference };

export async function readStoredTheme(): Promise<ThemePreference> {
	const stored = await browser.storage.local.get(THEME_STORAGE_KEY);

	return parseThemePreference(stored[THEME_STORAGE_KEY]);
}

export async function saveTheme(preference: ThemePreference): Promise<void> {
	await browser.storage.local.set({ [THEME_STORAGE_KEY]: preference });
}

export async function readStoredInterfaceLanguage(): Promise<InterfaceLanguagePreference> {
	const stored = await browser.storage.local.get(INTERFACE_LANGUAGE_STORAGE_KEY);

	return parseInterfaceLanguagePreference(stored[INTERFACE_LANGUAGE_STORAGE_KEY]);
}

export async function saveInterfaceLanguage(
	preference: InterfaceLanguagePreference,
): Promise<void> {
	await browser.storage.local.set({ [INTERFACE_LANGUAGE_STORAGE_KEY]: preference });
}

export async function readStoredDefaultTargetLanguage(): Promise<string | null> {
	const stored = await browser.storage.local.get(DEFAULT_TARGET_LANGUAGE_STORAGE_KEY);

	return parseDefaultTargetLanguage(stored[DEFAULT_TARGET_LANGUAGE_STORAGE_KEY]);
}

export async function saveDefaultTargetLanguage(value: string): Promise<void> {
	await browser.storage.local.set({ [DEFAULT_TARGET_LANGUAGE_STORAGE_KEY]: value });
}

export async function readStoredDefaultSourceLanguage(): Promise<string | null> {
	const stored = await browser.storage.local.get(DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY);

	return parseDefaultSourceLanguage(stored[DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY]);
}

export async function saveDefaultSourceLanguage(value: string): Promise<void> {
	await browser.storage.local.set({ [DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY]: value });
}

export function applyTheme(preference: ThemePreference): 'light' | 'dark' {
	const resolved = resolveThemePreference(
		preference,
		window.matchMedia('(prefers-color-scheme: dark)').matches,
	);

	document.documentElement.dataset.theme = resolved;

	return resolved;
}
