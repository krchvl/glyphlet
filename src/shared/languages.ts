import type { DefaultLanguages } from './settings';

export const AUTO_SOURCE = 'auto';

// The default keeps every existing call site on English display names; the UI
// passes the interface language explicitly so a localized popup does not list
// languages by their English names.
const DEFAULT_LANGUAGE_LOCALE = 'en';

// No catalog pair uses `auto` as a source, so no picker lists it today; the
// label stays English because it is never rendered in a localized surface.
const AUTO_DETECT_LABEL = 'Auto-detect';

// Display names are built per language and cached: constructing an
// `Intl.DisplayNames` is the expensive part, and language pickers re-render on
// every keystroke of their search field.
const displayNamesByLocale = new Map<string, Intl.DisplayNames>();
const scriptDisplayNamesByLocale = new Map<string, Intl.DisplayNames>();

function displayNamesFor(locale: string): Intl.DisplayNames {
	let names = displayNamesByLocale.get(locale);

	if (!names) {
		names = new Intl.DisplayNames([locale], { type: 'language' });
		displayNamesByLocale.set(locale, names);
	}

	return names;
}

function scriptDisplayNamesFor(locale: string): Intl.DisplayNames {
	let names = scriptDisplayNamesByLocale.get(locale);

	if (!names) {
		names = new Intl.DisplayNames([locale], { type: 'script' });
		scriptDisplayNamesByLocale.set(locale, names);
	}

	return names;
}

function displayName(code: string, locale: string): string | null {
	if (code === AUTO_SOURCE) {
		return AUTO_DETECT_LABEL;
	}

	try {
		return displayNamesFor(locale).of(code) ?? null;
	} catch {
		return null;
	}
}

export interface LanguageOption {
	value: string;
	label: string;
	disabled?: boolean;
}

export type LanguagePair = {
	sourceLanguage: string;
	targetLanguage: string;
};

type ParsedLanguageTag = {
	canonical: string;
	language: string;
	script: string | null;
	region: string | null;
	maximizedScript: string | null;
};

function parseLanguageTag(tag: string): ParsedLanguageTag | null {
	try {
		const [canonical] = Intl.getCanonicalLocales(tag);

		if (!canonical) {
			return null;
		}

		const locale = new Intl.Locale(canonical);
		const maximized = locale.maximize();

		return {
			canonical: canonical.toLowerCase(),
			language: locale.language.toLowerCase(),
			script: locale.script?.toLowerCase() ?? null,
			region: locale.region?.toLowerCase() ?? null,
			maximizedScript: maximized.script?.toLowerCase() ?? null,
		};
	} catch {
		return null;
	}
}

function scriptsMatch(inputScript: string, candidate: ParsedLanguageTag): boolean {
	const candidateScript = candidate.script ?? candidate.maximizedScript;

	return candidateScript === inputScript;
}

function regionsConflict(input: ParsedLanguageTag, candidate: ParsedLanguageTag): boolean {
	return input.region !== null && candidate.region !== null && input.region !== candidate.region;
}

// Resolves a declared or preferred language against the catalog without
// collapsing meaningful script or region variants into a different language.
// Returns null when the match is ambiguous; callers must then ask the user.
export function resolveSupportedLanguageTag(
	tag: string,
	supported: readonly string[],
): string | null {
	const input = parseLanguageTag(tag);

	if (!input) {
		return null;
	}

	const candidates = supported
		.map((code) => ({ code, parsed: parseLanguageTag(code) }))
		.filter(
			(candidate): candidate is { code: string; parsed: ParsedLanguageTag } =>
				candidate.parsed !== null,
		);

	const exact = candidates.find((candidate) => candidate.parsed.canonical === input.canonical);

	if (exact) {
		return exact.code;
	}

	const primary = candidates.filter((candidate) => candidate.parsed.language === input.language);

	if (primary.length === 0) {
		return null;
	}

	// A missing script is only inferred from the region. A bare language such
	// as `zh` or `sr` stays ambiguous when the catalog carries several scripts.
	const inputScript = input.script ?? (input.region !== null ? input.maximizedScript : null);

	if (inputScript !== null) {
		const scriptMatches = primary.filter(
			(candidate) =>
				scriptsMatch(inputScript, candidate.parsed) && !regionsConflict(input, candidate.parsed),
		);

		return scriptMatches.length === 1 ? scriptMatches[0]!.code : null;
	}

	if (primary.length === 1 && !regionsConflict(input, primary[0]!.parsed)) {
		return primary[0]!.code;
	}

	return null;
}

export function pairKey(sourceLanguage: string, targetLanguage: string): string {
	return `${sourceLanguage}>${targetLanguage}`;
}

export function buildSourceLanguageOptions(
	pairs: readonly LanguagePair[],
	locale: string = DEFAULT_LANGUAGE_LOCALE,
): LanguageOption[] {
	const sources = [...new Set(pairs.map((pair) => pair.sourceLanguage))];

	return buildLanguageOptions(sources, locale);
}

export function buildTargetLanguageOptions(
	pairs: readonly LanguagePair[],
	sourceLanguage: string,
	locale: string = DEFAULT_LANGUAGE_LOCALE,
): LanguageOption[] {
	const targets =
		sourceLanguage === AUTO_SOURCE
			? [...new Set(pairs.map((pair) => pair.targetLanguage))]
			: pairs
					.filter((pair) => pair.sourceLanguage === sourceLanguage)
					.map((pair) => pair.targetLanguage);

	return buildLanguageOptions(targets, locale);
}

export interface LanguageInfo {
	code: string;
	name: string;
	nativeName: string;
	script: string | null;
}

function scriptDisplayName(code: string, locale: string): string | null {
	try {
		const script = new Intl.Locale(code).maximize().script;

		return script ? (scriptDisplayNamesFor(locale).of(script) ?? null) : null;
	} catch {
		return null;
	}
}

export function buildLanguageOptions(
	codes: readonly string[],
	locale: string = DEFAULT_LANGUAGE_LOCALE,
): LanguageOption[] {
	return codes
		.map((code) => {
			const name = displayName(code, locale);

			return {
				value: code,
				label: name === null || name === code ? code : capitalizeLanguageName(name),
			};
		})
		.sort((a, b) => a.label.localeCompare(b.label, locale));
}

export function resolveLanguagePairDefaults(
	defaults: DefaultLanguages,
	options: readonly LanguageOption[],
): { sourceLanguage: string; targetLanguage: string } {
	const available = new Set(options.map((option) => option.value));
	const targetLanguage =
		defaults.targetLanguage !== null && available.has(defaults.targetLanguage)
			? defaults.targetLanguage
			: '';
	const sourceLanguage =
		defaults.sourceLanguage !== null &&
		available.has(defaults.sourceLanguage) &&
		defaults.sourceLanguage !== targetLanguage
			? defaults.sourceLanguage
			: '';

	return { sourceLanguage, targetLanguage };
}

const nativeDisplayNames = new Map<string, Intl.DisplayNames>();

// `Intl.DisplayNames` returns the grammatical form of a language name: ru, es,
// fr and it are lowercase. That is correct inside a sentence, but a list entry,
// chip or heading starts with a capital, so those surfaces apply this.
export function capitalizeLanguageName(name: string): string {
	return name === '' ? name : name.charAt(0).toUpperCase() + name.slice(1);
}

function nativeDisplayName(code: string): string {
	let names = nativeDisplayNames.get(code);

	if (!names) {
		try {
			names = new Intl.DisplayNames([code], { type: 'language' });
		} catch {
			return '';
		}

		nativeDisplayNames.set(code, names);
	}

	try {
		return names.of(code) ?? '';
	} catch {
		return '';
	}
}

export function getLanguageInfo(
	code: string,
	locale: string = DEFAULT_LANGUAGE_LOCALE,
): LanguageInfo {
	return {
		code,
		name: displayName(code, locale) ?? code,
		nativeName: nativeDisplayName(code),
		script: scriptDisplayName(code, locale),
	};
}
