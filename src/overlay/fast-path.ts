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

export function findExactUserSegmentRule(input: ExactSegmentLookup): OverlayRule | null {
	const userRules = input.snapshot.rules.filter((rule) => rule.origin === 'user');

	return findExactSegmentRule({ ...input, snapshot: { ...input.snapshot, rules: userRules } });
}

export function visibleTextOfHtmlSegment(html: string): string {
	return textPartsOfHtml(html)
		.map((part) => decodeHtmlText(part))
		.join('');
}

function textPartsOfHtml(html: string): string[] {
	return html.split(/(<[^>]*>)/gu).filter((part) => !(part.startsWith('<') && part.endsWith('>')));
}

function decodeHtmlText(text: string): string {
	return text
		.replace(/&lt;/gu, '<')
		.replace(/&gt;/gu, '>')
		.replace(/&quot;/gu, '"')
		.replace(/&#39;/gu, "'")
		.replace(/&amp;/gu, '&');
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
