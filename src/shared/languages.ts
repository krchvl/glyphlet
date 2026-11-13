const displayNames = new Intl.DisplayNames(['en'], { type: 'language' });
const scriptDisplayNames = new Intl.DisplayNames(['en'], { type: 'script' });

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

export function countCounterparts(code: string, pairs: readonly LanguagePair[]): number {
	const counterparts = new Set<string>();

	for (const pair of pairs) {
		if (pair.sourceLanguage === code) {
			counterparts.add(pair.targetLanguage);
		}

		if (pair.targetLanguage === code) {
			counterparts.add(pair.sourceLanguage);
		}
	}

	return counterparts.size;
}

export function buildLanguageOptions(codes: readonly string[]): LanguageOption[] {
	return codes
		.map((code) => ({ value: code, label: displayName(code) ?? code }))
		.sort((a, b) => a.label.localeCompare(b.label));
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
