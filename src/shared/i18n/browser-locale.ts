import { resolveLocale } from './resolve-locale';
import { DEFAULT_LOCALE } from './types';
import type { Locale } from './types';

// The entrypoint owns locale resolution: it is the only place that asks the
// browser for its interface language, and the result is passed down unchanged.
export function resolveUiLocale(): Locale {
	try {
		return resolveLocale(browser.i18n.getUILanguage());
	} catch {
		return DEFAULT_LOCALE;
	}
}
