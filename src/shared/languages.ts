const displayNames = new Intl.DisplayNames(['en'], { type: 'language' });
const scriptDisplayNames = new Intl.DisplayNames(['en'], { type: 'script' });

import type { DefaultLanguages } from './settings';

export const AUTO_SOURCE = 'auto';

const AUTO_DETECT_LABEL = 'Auto-detect';

function displayName(code: string): string | null {
	if (code === AUTO_SOURCE) {
		return AUTO_DETECT_LABEL;
	}

	try {
		return displayNames.of(code) ?? null;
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

export function buildSourceLanguageOptions(pairs: readonly LanguagePair[]): LanguageOption[] {
	const sources = [...new Set(pairs.map((pair) => pair.sourceLanguage))];

	return buildLanguageOptions(sources);
}

export function buildTargetLanguageOptions(
	pairs: readonly LanguagePair[],
	sourceLanguage: string,
): LanguageOption[] {
	const targets =
		sourceLanguage === AUTO_SOURCE
			? [...new Set(pairs.map((pair) => pair.targetLanguage))]
			: pairs
					.filter((pair) => pair.sourceLanguage === sourceLanguage)
					.map((pair) => pair.targetLanguage);

	return buildLanguageOptions(targets);
}

export interface LanguageInfo {
	code: string;
	name: string;
	nativeName: string;
	script: string | null;
	rightToLeft: boolean;
}

const RTL_LANGUAGES = new Set([
	'ar',
	'arc',
	'ckb',
	'dv',
	'fa',
	'he',
	'mzn',
	'nqo',
	'ps',
	'sd',
	'ug',
	'ur',
	'yi',
]);

function scriptDisplayName(code: string): string | null {
	try {
		const script = new Intl.Locale(code).maximize().script;

		return script ? (scriptDisplayNames.of(script) ?? null) : null;
	} catch {
		return null;
	}
}

export function buildLanguageOptions(codes: readonly string[]): LanguageOption[] {
	return codes
		.map((code) => ({ value: code, label: displayName(code) ?? code }))
		.sort((a, b) => a.label.localeCompare(b.label));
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

	let nativeName = '';

	try {
		nativeName = names.of(code) ?? '';
	} catch {
		return '';
	}

	return nativeName.charAt(0).toUpperCase() + nativeName.slice(1);
}

export function getLanguageInfo(code: string): LanguageInfo {
	return {
		code,
		name: displayName(code) ?? code,
		nativeName: nativeDisplayName(code),
		script: scriptDisplayName(code),
		rightToLeft: RTL_LANGUAGES.has(code),
	};
}
