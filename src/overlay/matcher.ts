import {
	buildComparisonView,
	buildNormalizedView,
	foldRuleSource,
	normalizeRuleSource,
	originalRange,
} from './normalize';
import type { NormalizedView } from './normalize';
import type { OverlayConflict, OverlayMatch, OverlayMatchSet, OverlayRule } from './types';

// A match may not start or end inside a larger alphanumeric or underscore-delimited word,
// and matching must not assume ASCII spacing (dictionaries.md §7).
const WORD_CHAR_PATTERN = /[\p{L}\p{N}_]/u;

const MAX_SCAN_CANDIDATES = 4096;

// The caller supplies the rules that are already eligible for the translation leg, so the
// matcher does not re-check language tags or the enabled flag.
export function findMatches(sourceText: string, rules: readonly OverlayRule[]): OverlayMatchSet {
	const view = buildNormalizedView(sourceText);

	if (view === null) {
		return { matches: [], truncated: false };
	}

	const sensitive = collectCandidates(view, filterByCase(rules, true), true);
	const insensitive = collectCandidates(view, filterByCase(rules, false), false);

	if (sensitive.truncated || insensitive.truncated) {
		return { matches: [], truncated: true };
	}

	return {
		matches: select(sensitive.candidates.concat(insensitive.candidates)),
		truncated: false,
	};
}

type DomainCandidate = {
	readonly rule: OverlayRule;
	readonly start: number;
	readonly end: number;
	readonly length: number;
	readonly coversWholeSegment: boolean;
};

type DomainScan = {
	readonly candidates: DomainCandidate[];
	readonly truncated: boolean;
};

function collectCandidates(
	view: NormalizedView,
	rules: readonly OverlayRule[],
	caseSensitive: boolean,
): DomainScan {
	const domain = buildComparisonView(view, !caseSensitive);
	const buckets = bucketRules(rules, !caseSensitive);
	const candidates: DomainCandidate[] = [];

	for (let position = 0; position < domain.text.length; position += 1) {
		const bucket = buckets.get(domain.text[position] ?? '');

		if (bucket === undefined) {
			continue;
		}

		for (const entry of bucket) {
			const needleEnd = position + entry.needle.length;

			if (!domain.text.startsWith(entry.needle, position)) {
				continue;
			}

			if (
				entry.rule.boundary === 'whole_term' &&
				!isWordBoundary(domain.text, position, needleEnd)
			) {
				continue;
			}

			const range = originalRange(domain, position, needleEnd);

			if (range === null) {
				continue;
			}

			candidates.push({
				rule: entry.rule,
				start: range.start,
				end: range.end,
				length: entry.needle.length,
				coversWholeSegment: position === 0 && needleEnd === domain.text.length,
			});

			if (candidates.length > MAX_SCAN_CANDIDATES) {
				return { candidates: [], truncated: true };
			}
		}
	}

	return { candidates, truncated: false };
}

type BucketEntry = {
	readonly rule: OverlayRule;
	readonly needle: string;
};

function bucketRules(rules: readonly OverlayRule[], foldCase: boolean): Map<string, BucketEntry[]> {
	const buckets = new Map<string, BucketEntry[]>();

	for (const rule of rules) {
		const normalized =
			rule.normalizedSource.length > 0 ? rule.normalizedSource : normalizeRuleSource(rule.source);
		const needle = foldRuleSource(normalized, foldCase);

		if (needle.length === 0) {
			continue;
		}

		const key = needle[0] ?? '';
		const bucket = buckets.get(key);

		if (bucket === undefined) {
			buckets.set(key, [{ rule, needle }]);
			continue;
		}

		bucket.push({ rule, needle });
	}

	return buckets;
}

function filterByCase(rules: readonly OverlayRule[], caseSensitive: boolean): OverlayRule[] {
	return rules.filter((rule) => rule.caseSensitive === caseSensitive);
}

function isWordBoundary(text: string, start: number, end: number): boolean {
	const before = start > 0 ? text[start - 1] : undefined;
	const after = end < text.length ? text[end] : undefined;

	if (before !== undefined && WORD_CHAR_PATTERN.test(before)) {
		return false;
	}

	return after === undefined || !WORD_CHAR_PATTERN.test(after);
}

function select(candidates: readonly DomainCandidate[]): OverlayMatch[] {
	const ordered = candidates.slice().sort(compareCandidates);
	const matches: OverlayMatch[] = [];
	let acceptedEnd = 0;
	let acceptedSpan: { start: number; end: number } | null = null;

	for (const candidate of ordered) {
		if (candidate.start < acceptedEnd) {
			matches.push(toMatch(candidate, false, conflictKind(acceptedSpan, candidate)));
			continue;
		}

		acceptedSpan = { start: candidate.start, end: candidate.end };
		acceptedEnd = candidate.end;
		matches.push(toMatch(candidate, true, null));
	}

	return matches;
}

function conflictKind(
	acceptedSpan: { start: number; end: number } | null,
	candidate: DomainCandidate,
): OverlayConflict {
	if (
		acceptedSpan !== null &&
		acceptedSpan.start === candidate.start &&
		acceptedSpan.end === candidate.end
	) {
		return 'same_span';
	}

	return 'overlapping';
}

function compareCandidates(left: DomainCandidate, right: DomainCandidate): number {
	if (left.start !== right.start) {
		return left.start - right.start;
	}

	if (left.length !== right.length) {
		return right.length - left.length;
	}

	const originOrder = originRank(left.rule) - originRank(right.rule);

	if (originOrder !== 0) {
		return originOrder;
	}

	if (left.rule.priority !== right.rule.priority) {
		return right.rule.priority - left.rule.priority;
	}

	return left.rule.id < right.rule.id ? -1 : left.rule.id > right.rule.id ? 1 : 0;
}

function originRank(rule: OverlayRule): number {
	return rule.origin === 'user' ? 0 : 1;
}

function toMatch(
	candidate: DomainCandidate,
	selected: boolean,
	conflict: OverlayConflict | null,
): OverlayMatch {
	return {
		rule: candidate.rule,
		start: candidate.start,
		end: candidate.end,
		coversWholeSegment: candidate.coversWholeSegment,
		selected,
		conflict,
	};
}
