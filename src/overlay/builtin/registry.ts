import enRuUiPhrases from './en-ru.ui-phrases.json';
import {
	builtinRulesOf,
	describeManifestId,
	validateBuiltinOverlayManifest,
} from './manifest-schema';
import type { BuiltinOverlayManifest } from './manifest-schema';
import type { OverlayRule } from '../types';

// Adding a language pair means adding a manifest file and a line here: the core never learns about
// pairs, and a missing set simply yields no rules for that direction (dictionaries.md §2).
export const BUILTIN_OVERLAYS: readonly unknown[] = [enRuUiPhrases];

// A set is what the user switches: the phrases inside it are shipped wording, so the unit of
// control and of display is the set rather than one entry of it (dictionaries.md §4).
export type BuiltinSetRecord = {
	readonly id: string;
	readonly name: string;
	readonly version: string;
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
	readonly entryCount: number;
	readonly rules: readonly OverlayRule[];
};

export type BuiltinRejection = {
	readonly setId: string;
	readonly message: string;
};

export type BuiltinLoadOutcome = {
	readonly sets: readonly BuiltinSetRecord[];
	readonly rejected: readonly BuiltinRejection[];
};

// One broken manifest must not remove the working sets, and no failure here may reach the
// translation path as an exception: the caller turns a rejected set into a diagnostic line.
export function loadBuiltinOverlays(
	values: readonly unknown[] = BUILTIN_OVERLAYS,
): BuiltinLoadOutcome {
	const sets: BuiltinSetRecord[] = [];
	const rejected: BuiltinRejection[] = [];

	for (const value of values) {
		const result = validateBuiltinOverlayManifest(value);

		if (!result.success) {
			rejected.push({ setId: describeManifestId(value), message: result.error.message });
			continue;
		}

		const manifest: BuiltinOverlayManifest = result.data;
		const rules = builtinRulesOf(manifest);

		sets.push({
			id: manifest.id,
			name: manifest.name,
			version: manifest.version,
			sourceLanguage: manifest.sourceLanguage,
			targetLanguage: manifest.targetLanguage,
			entryCount: manifest.entries.length,
			rules,
		});
	}

	return {
		sets: Object.freeze(sets),
		rejected: Object.freeze(rejected),
	};
}

// Rules a switched-off set stops contributing, which is the whole of what turning it off does:
// nothing is written about the set itself, so switching it back restores the shipped wording.
export function rulesOfSets(sets: readonly BuiltinSetRecord[]): readonly OverlayRule[] {
	return sets.flatMap((set) => [...set.rules]);
}
