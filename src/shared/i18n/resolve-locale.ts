import { DEFAULT_LOCALE, SUPPORTED_LOCALES, SYSTEM_INTERFACE_LANGUAGE } from './types';
import type { InterfaceLanguagePreference, Locale } from './types';

type ParsedTag = {
	language: string;
	script: string | null;
	region: string | null;
	maximizedScript: string | null;
};

// Chrome and Firefox report the UI language as a BCP-47 tag such as `de-AT` or
// `zh-CN`. Only the languages Glyphlet ships count; anything else falls back to
// the default locale rather than to a guess.
export function resolveLocale(browserLanguage: string | null | undefined): Locale {
	const input = typeof browserLanguage === 'string' ? parseTag(browserLanguage) : null;

	if (input === null) {
		return DEFAULT_LOCALE;
	}

	const supported = SUPPORTED_LOCALES.map((code) => ({ code, parsed: parseTag(code) })).filter(
		(entry): entry is { code: Locale; parsed: ParsedTag } =>
			entry.parsed !== null && entry.parsed.language === input.language,
	);

	const exact = supported.find(
		(entry) => entry.parsed.script === input.script && entry.parsed.region === input.region,
	);

	if (exact !== undefined) {
		return exact.code;
	}

	// `de-AT` belongs to `de`: a plain-language locale covers every region of it.
	if (supported.length === 1 && supported[0]!.parsed.region === null) {
		return supported[0]!.code;
	}

	// A script or region variant only matches when the script agrees: `zh-Hans`
	// is Simplified Chinese, while `zh-TW` is Traditional and must not be shown
	// Simplified copy. A bare `zh` is ambiguous and stays on the default locale.
	const inputScript = input.script ?? (input.region === null ? null : input.maximizedScript);

	if (inputScript === null) {
		return DEFAULT_LOCALE;
	}

	const scriptMatch = supported.find((entry) => {
		const candidateScript = entry.parsed.script ?? entry.parsed.maximizedScript;
		const regionAgrees =
			input.region === null || entry.parsed.region === null || entry.parsed.region === input.region;

		return candidateScript === inputScript && regionAgrees;
	});

	return scriptMatch?.code ?? DEFAULT_LOCALE;
}

function parseTag(tag: string): ParsedTag | null {
	const trimmed = tag.trim().replace('_', '-');

	if (trimmed === '') {
		return null;
	}

	try {
		const [canonical] = Intl.getCanonicalLocales(trimmed);

		if (!canonical) {
			return null;
		}

		const locale = new Intl.Locale(canonical);

		return {
			language: locale.language.toLowerCase(),
			script: locale.script?.toLowerCase() ?? null,
			region: locale.region?.toLowerCase() ?? null,
			maximizedScript: locale.maximize().script?.toLowerCase() ?? null,
		};
	} catch {
		return null;
	}
}

export function resolveInterfaceLocale(
	preference: InterfaceLanguagePreference,
	browserLanguage: string | null | undefined,
): Locale {
	return preference === SYSTEM_INTERFACE_LANGUAGE ? resolveLocale(browserLanguage) : preference;
}

// Chrome's `_locales` directories use underscores; the app code uses BCP-47 tags.
export function toLocaleDirectoryName(locale: Locale): string {
	return locale.replace('-', '_');
}
