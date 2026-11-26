import { normalizeRuleSource } from './normalize';
import { selectEligibleRules } from './selector';
import type { LanguagePair } from './selector';
import type { OverlayRule, OverlaySnapshot } from './types';

export type ExactSegmentLookup = {
	readonly text: string;
	readonly snapshot: OverlaySnapshot;
	readonly pair: LanguagePair;
};

// When the segment is exactly one rule there is nothing left for the engine to translate, so the
// caller can return without loading a model. Only a full-segment equality qualifies: a rule that
// covers part of the segment still needs the translation to exist around it.
export function findExactSegmentRule(input: ExactSegmentLookup): OverlayRule | null {
	const eligible = selectEligibleRules(input.snapshot, input.pair);

	if (eligible.length === 0) {
		return null;
	}

	const normalized = normalizeRuleSource(input.text);

	if (normalized.length === 0) {
		return null;
	}

	const folded = normalized.toLowerCase();
	const hits = eligible.filter((rule) => coversSegment(rule, normalized, folded));

	return hits.reduce(preferredRule, null);
}

function coversSegment(rule: OverlayRule, normalized: string, folded: string): boolean {
	return rule.caseSensitive
		? normalized === rule.normalizedSource
		: folded === rule.normalizedSource.toLowerCase();
}

function preferredRule(best: OverlayRule | null, candidate: OverlayRule): OverlayRule {
	if (best === null) {
		return candidate;
	}

	if (best.origin !== candidate.origin) {
		return candidate.origin === 'user' ? candidate : best;
	}

	if (best.priority !== candidate.priority) {
		return candidate.priority > best.priority ? candidate : best;
	}

	return candidate.id < best.id ? candidate : best;
}
