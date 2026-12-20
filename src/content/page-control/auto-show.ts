import { isLanguageSuppressed, isSiteSuppressed } from '@/shared/banner-preferences';
import type { BannerPreferences } from '@/shared/banner-preferences';
import { resolveSupportedLanguageTag } from '@/shared/languages';
import type { LanguagePair } from '@/shared/languages';

export type BannerPair = {
	sourceLanguage: string;
	targetLanguage: string;
	supported: boolean;
};

function unique(values: readonly string[]): string[] {
	return [...new Set(values)];
}

function hasPair(pairs: readonly LanguagePair[], source: string, target: string): boolean {
	return pairs.some((pair) => pair.sourceLanguage === source && pair.targetLanguage === target);
}

function normalizeDeclaredTag(tag: string): string | null {
	try {
		const [canonical] = Intl.getCanonicalLocales(tag.trim());

		return canonical ? canonical.toLowerCase() : null;
	} catch {
		return null;
	}
}

export function resolveAutoShowPair(input: {
	declaredLanguage: string | null;
	browserLanguage: string | null;
	storedTargetLanguage: string | null;
	defaultTargetLanguage: string | null;
	defaultSourceLanguage: string | null;
	pairs: readonly LanguagePair[];
	preferences: BannerPreferences;
	origin: string;
	now: number;
}): BannerPair | null {
	if (input.browserLanguage === null) {
		return null;
	}

	const sources = unique(input.pairs.map((pair) => pair.sourceLanguage));

	// Source priority: the language the page declares, then the default source preference
	// when the page declares nothing or an unsupported language.
	const source =
		(input.declaredLanguage === null
			? null
			: resolveSupportedLanguageTag(input.declaredLanguage, sources)) ??
		(input.defaultSourceLanguage === null
			? null
			: resolveSupportedLanguageTag(input.defaultSourceLanguage, sources));

	if (source === null) {
		return null;
	}

	if (resolveSupportedLanguageTag(input.browserLanguage, [source]) === source) {
		return null;
	}

	const targetsForSource = unique(
		input.pairs.filter((pair) => pair.sourceLanguage === source).map((pair) => pair.targetLanguage),
	);

	// Target priority: the last explicitly selected language, then the global
	// default preference, then the browser UI language.
	const preferredTargets = [
		input.storedTargetLanguage === null
			? null
			: resolveSupportedLanguageTag(input.storedTargetLanguage, targetsForSource),
		input.defaultTargetLanguage === null
			? null
			: resolveSupportedLanguageTag(input.defaultTargetLanguage, targetsForSource),
		resolveSupportedLanguageTag(input.browserLanguage, targetsForSource),
	];

	const target =
		preferredTargets.find((candidate): candidate is string => candidate !== null) ??
		targetsForSource.find((candidate) => candidate !== source);

	if (target === undefined || target === source) {
		return null;
	}

	if (
		isLanguageSuppressed(input.preferences, source) ||
		isSiteSuppressed(input.preferences, input.origin, input.now)
	) {
		return null;
	}

	return { sourceLanguage: source, targetLanguage: target, supported: true };
}

export function resolveManualPair(input: {
	declaredLanguage: string | null;
	browserLanguage: string | null;
	storedTargetLanguage: string | null;
	defaultTargetLanguage: string | null;
	defaultSourceLanguage: string | null;
	pairs: readonly LanguagePair[];
}): BannerPair | null {
	if (input.pairs.length === 0) {
		return null;
	}

	const sources = unique(input.pairs.map((pair) => pair.sourceLanguage));
	const targets = unique(input.pairs.map((pair) => pair.targetLanguage));

	// Source priority: the language the page declares when it is supported, then the default
	// source preference, then the declared language as an unsupported selection.
	const resolvedSource =
		input.declaredLanguage === null
			? null
			: resolveSupportedLanguageTag(input.declaredLanguage, sources);
	const source =
		resolvedSource ??
		(input.defaultSourceLanguage === null
			? null
			: resolveSupportedLanguageTag(input.defaultSourceLanguage, sources)) ??
		(input.declaredLanguage === null ? null : normalizeDeclaredTag(input.declaredLanguage)) ??
		sources[0]!;

	const targetsForSource = unique(
		input.pairs.filter((pair) => pair.sourceLanguage === source).map((pair) => pair.targetLanguage),
	);

	// Same target priority as the auto path: last selected, global default,
	// then the browser UI language.
	const preferredTargets = [
		input.storedTargetLanguage === null
			? null
			: resolveSupportedLanguageTag(input.storedTargetLanguage, targetsForSource),
		input.defaultTargetLanguage === null
			? null
			: resolveSupportedLanguageTag(input.defaultTargetLanguage, targetsForSource),
		input.browserLanguage === null
			? null
			: resolveSupportedLanguageTag(input.browserLanguage, targetsForSource),
	];

	let target =
		preferredTargets.find((candidate): candidate is string => candidate !== null) ??
		targetsForSource.find((candidate) => candidate !== source) ??
		targetsForSource[0] ??
		(input.browserLanguage === null
			? null
			: resolveSupportedLanguageTag(input.browserLanguage, targets)) ??
		targets[0]!;

	if (target === source) {
		target =
			targetsForSource.find((candidate) => candidate !== source) ??
			targets.find((candidate) => candidate !== source) ??
			target;
	}

	return {
		sourceLanguage: source,
		targetLanguage: target,
		supported: hasPair(input.pairs, source, target),
	};
}
