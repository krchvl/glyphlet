import { resolveInterfaceLocale } from './resolve-locale';
import { DEFAULT_LOCALE, SYSTEM_INTERFACE_LANGUAGE } from './types';
import type { InterfaceLanguagePreference, Locale } from './types';

// This module is the only place that asks the browser for its interface
// language; callers pass the resolved locale down unchanged.
export function resolveUiLocale(
	preference: InterfaceLanguagePreference = SYSTEM_INTERFACE_LANGUAGE,
): Locale {
	if (preference !== SYSTEM_INTERFACE_LANGUAGE) {
		return preference;
	}

	try {
		return resolveInterfaceLocale(preference, browser.i18n.getUILanguage());
	} catch {
		return DEFAULT_LOCALE;
	}
}
