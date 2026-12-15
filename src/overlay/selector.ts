import type { OverlayRule, OverlaySnapshot } from './types';

// The pair must already be the catalog-resolved one: dictionary tags are canonical model
// catalog identifiers, and the catalog resolver is the only place that is allowed to relate
// a locale such as en-US to a catalog language (dictionaries.md §3).
export type LanguagePair = {
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
};

export function ruleKey(
	rule: Pick<OverlayRule, 'sourceLanguage' | 'targetLanguage' | 'normalizedSource'>,
): string {
	return JSON.stringify([rule.sourceLanguage, rule.targetLanguage, rule.normalizedSource]);
}

export function pairKey(pair: LanguagePair): string {
	return `${pair.sourceLanguage}\u0000${pair.targetLanguage}`;
}

export function selectEligibleRules(
	snapshot: OverlaySnapshot,
	pair: LanguagePair,
): readonly OverlayRule[] {
	return snapshot.rules.filter(
		(rule) =>
			rule.enabled &&
			rule.sourceLanguage === pair.sourceLanguage &&
			rule.targetLanguage === pair.targetLanguage,
	);
}
