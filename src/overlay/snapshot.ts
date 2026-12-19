import { NO_DICTIONARY_RULES_FINGERPRINT } from '@/shared/messaging';

import { fingerprintOf, builtinDigestOf } from './fingerprint';
import { ruleKey } from './selector';
import type { OverlayRule, OverlaySnapshot } from './types';

export const EMPTY_SNAPSHOT: OverlaySnapshot = Object.freeze({
	rules: Object.freeze([]) as readonly OverlayRule[],
	keepWords: Object.freeze([]),
	revision: 0,
	fingerprint: NO_DICTIONARY_RULES_FINGERPRINT,
	builtinDigest: NO_DICTIONARY_RULES_FINGERPRINT,
});

export type ComposeSnapshotInput = {
	readonly builtins: readonly OverlayRule[];
	readonly userRules: readonly OverlayRule[];
	readonly keepWords?: readonly import('./types').KeepWord[];
	readonly revision: number;
};

// A user rule with the same directional key replaces the built-in it overrides while the
// built-in record itself stays untouched, so deleting the override reveals it again
// (dictionaries.md §4).
export function composeSnapshot(input: ComposeSnapshotInput): OverlaySnapshot {
	const byKey = new Map<string, OverlayRule>();

	for (const rule of input.builtins) {
		byKey.set(ruleKey(rule), rule);
	}

	// A user rule takes its key over the built-in only while it is on, so switching an override off
	// reveals the built-in phrase again rather than removing the term from the overlay.
	for (const rule of input.userRules) {
		const key = ruleKey(rule);
		const overridden = byKey.get(key);

		if (overridden !== undefined && !rule.enabled) {
			continue;
		}

		byKey.set(key, rule);
	}

	const rules = Object.freeze(
		[...byKey.values()]
			.map((rule) => Object.freeze(rule))
			.sort((left, right) => compareText(ruleKey(left), ruleKey(right))),
	);
	const keepWords = Object.freeze(
		(input.keepWords ?? [])
			.filter((word) => word.enabled)
			.map((word) => Object.freeze({ ...word }))
			.sort((left, right) => compareText(left.normalizedWord, right.normalizedWord)),
	);
	const revision = input.revision;

	return Object.freeze({
		rules,
		keepWords,
		revision,
		fingerprint: fingerprintOf(rules, revision, keepWords),
		builtinDigest: builtinDigestOf(rules),
	});
}

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}
