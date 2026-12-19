import { sha256HexOfJson } from '@/models/canonical-json';

import { ruleKey } from './selector';
import type { KeepWord, OverlayRule } from './types';
import { OVERLAY_SCHEMA_VERSION } from './types';

const FINGERPRINT_LENGTH = 16;

// Translation caches must key on the rule set that produced a result, so the fingerprint is a
// deterministic hash of every field that can change an outcome, independent of rule order
// (dictionaries.md §11).
export function fingerprintOf(
	rules: readonly OverlayRule[],
	revision: number,
	keepWords: readonly KeepWord[] = [],
): string {
	return sha256HexOfJson({
		schemaVersion: OVERLAY_SCHEMA_VERSION,
		revision,
		rules: rules.map(canonicalProjection).sort(compareText),
		keepWords: keepWords
			.map((word) => JSON.stringify([word.id, word.normalizedWord]))
			.sort(compareText),
	}).slice(0, FINGERPRINT_LENGTH);
}

export function builtinDigestOf(rules: readonly OverlayRule[]): string {
	return sha256HexOfJson(
		rules
			.filter((rule) => rule.origin === 'builtin')
			.map(canonicalProjection)
			.sort(compareText),
	).slice(0, FINGERPRINT_LENGTH);
}

function canonicalProjection(rule: OverlayRule): string {
	return JSON.stringify([
		ruleKey(rule),
		rule.target,
		rule.source,
		rule.caseSensitive ? 1 : 0,
		rule.boundary,
		rule.targetCase,
		rule.enabled ? 1 : 0,
		rule.priority,
	]);
}

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}
