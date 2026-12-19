import { normalizeRuleSource } from '@/overlay/normalize';
import { EMPTY_SNAPSHOT, composeSnapshot } from '@/overlay/snapshot';
import { ruleKey } from '@/overlay/selector';
import { OVERLAY_SCHEMA_VERSION } from '@/overlay/types';
import { loadBuiltinOverlays } from '@/overlay/builtin/registry';
import type { DictionaryBuiltinSetEntry } from '@/shared/messaging';
import type { BuiltinSetRecord } from '@/overlay/builtin/registry';
import type { DictionaryRepository, KeepDictionaryDraft } from './dictionary-repository';
import type { LanguagePair } from '@/overlay/selector';
import type {
	OverlayBoundary,
	OverlayRule,
	OverlaySnapshot,
	OverlayTargetCase,
	KeepWord,
} from '@/overlay/types';

import { generateIdentifier } from '@/shared/messaging';

import { createStorageError } from '@/background/storage/storage-errors';
import { dictionaryRuleKeyOf } from './dictionary-database';

export type DictionaryRuleDraft = {
	sourceLanguage: string;
	targetLanguage: string;
	source: string;
	target: string;
	caseSensitive?: boolean;
	boundary?: OverlayBoundary;
	targetCase?: OverlayTargetCase;
	enabled?: boolean;
	priority?: number;
};

export type DictionaryRuleChanges = Partial<
	Omit<DictionaryRuleDraft, 'sourceLanguage' | 'targetLanguage'>
>;

// The user's own row, kept next to the shipped phrase it stands in for so the interface can say
// "replaces a built-in phrase" and name the restore that removing it performs.
export type DictionaryRuleView = {
	rule: OverlayRule;
	overriddenBuiltin: OverlayRule | null;
};

export type DictionaryBuiltinWordView = {
	setId: string;
	source: string;
	target: string;
	overriddenBy: OverlayRule | null;
};

export type DictionaryRuleList = {
	sets: readonly DictionaryBuiltinSetEntry[];
	words: readonly DictionaryBuiltinWordView[];
	rules: readonly DictionaryRuleView[];
	diagnostics: readonly string[];
};

export type KeepDictionaryView = {
	id: string;
	name: string;
	enabled: boolean;
	words: readonly Pick<KeepWord, 'id' | 'word'>[];
};

export type DictionaryManager = {
	// Never rejects: the translation path awaits this on every request, and a dictionary problem
	// must not cost the user a translation (dictionaries.md §10).
	snapshot: () => Promise<OverlaySnapshot>;
	listRules: (pair: LanguagePair) => Promise<DictionaryRuleList>;
	addRule: (draft: DictionaryRuleDraft) => Promise<OverlayRule>;
	editRule: (previous: OverlayRule, changes: DictionaryRuleChanges) => Promise<OverlayRule>;
	removeRule: (rule: OverlayRule) => Promise<boolean>;
	// Whether a rule stands in for a shipped one, which is what makes deleting it restore the
	// built-in phrase instead of removing the term. Answered without a read because the editing
	// surface has to say it right after a save.
	isOverridingBuiltin: (rule: OverlayRule) => boolean;
	// Whether an id belongs to shipped wording rather than to a row the user saved, which is what
	// lets a write naming a built-in be refused with the reason that is true for it.
	ownsBuiltinRule: (id: string) => boolean;
	// A set is the unit the user controls: its phrases ship inside the extension, so they are
	// switched as a group rather than edited one by one.
	listSets: (pair?: LanguagePair) => Promise<DictionaryBuiltinSetEntry[]>;
	setSetEnabled: (input: {
		setId: string;
		enabled: boolean;
	}) => Promise<DictionaryBuiltinSetEntry[]>;
	listKeepDictionaries: () => Promise<KeepDictionaryView[]>;
	createKeepDictionary: (name: string) => Promise<KeepDictionaryView>;
	deleteKeepDictionary: (id: string) => Promise<boolean>;
	setKeepDictionaryEnabled: (id: string, enabled: boolean) => Promise<KeepDictionaryView>;
	addKeepWord: (dictionaryId: string, word: string) => Promise<KeepDictionaryView>;
	updateKeepWord: (
		dictionaryId: string,
		wordId: string,
		word: string,
	) => Promise<KeepDictionaryView>;
	deleteKeepWord: (dictionaryId: string, wordId: string) => Promise<KeepDictionaryView>;
};

export type DictionaryManagerOptions = {
	repository: DictionaryRepository;
	builtinValues?: readonly unknown[];
};

export function createDictionaryManager(options: DictionaryManagerOptions): DictionaryManager {
	const { repository } = options;
	const builtinValues = options.builtinValues;

	let builtins: ReturnType<typeof loadBuiltinOverlays> | null = null;
	let cached: OverlaySnapshot | null = null;
	let cacheGeneration = 0;
	let knownDisabled: ReadonlySet<string> = EMPTY_DISABLED;

	// A rejected manifest removes only its own set, and the reason is decided once per runtime
	// rather than re-derived for every snapshot.
	function builtinOutcome(): ReturnType<typeof loadBuiltinOverlays> {
		if (builtins === null) {
			builtins = loadBuiltinOverlays(builtinValues);
		}

		return builtins;
	}

	// Absence of a row means shipped and active, so the disabled ids are the whole of the stored
	// state and a set the extension added since still applies without the user opting in. The last
	// read answer is remembered because the editing surface has to name a restore right after a
	// save, without a second read.
	async function disabledSetIds(): Promise<Set<string>> {
		const generation = cacheGeneration;
		const states = await repository.listSetStates();
		const disabled = new Set(states.filter((state) => !state.enabled).map((state) => state.setId));

		if (generation === cacheGeneration) {
			knownDisabled = disabled;
		}

		return disabled;
	}

	function setsOf(pair?: LanguagePair): readonly BuiltinSetRecord[] {
		return builtinOutcome().sets.filter((set) => pair === undefined || inPair(set, pair));
	}

	function viewOf(set: BuiltinSetRecord, disabled: ReadonlySet<string>): DictionaryBuiltinSetEntry {
		return {
			id: set.id,
			name: set.name,
			version: set.version,
			sourceLanguage: set.sourceLanguage,
			targetLanguage: set.targetLanguage,
			entryCount: set.entryCount,
			enabled: !disabled.has(set.id),
		};
	}

	function rulesOfActiveSets(disabled: ReadonlySet<string>): OverlayRule[] {
		return builtinOutcome()
			.sets.filter((set) => !disabled.has(set.id))
			.flatMap((set) => [...set.rules]);
	}

	async function load(): Promise<OverlaySnapshot> {
		const disabled = await disabledSetIds();
		const [ruleRead, meta, dictionaries] = await Promise.all([
			repository.listRules(),
			repository.readMeta(),
			repository.listKeepDictionaries(),
		]);
		const wordReads = await Promise.all(
			dictionaries
				.filter((dictionary) => dictionary.enabled)
				.map((dictionary) => repository.listKeepWords(dictionary.id)),
		);
		const keepWords: KeepWord[] = wordReads.flat().map((word) => ({
			id: word.id,
			word: word.word,
			normalizedWord: word.normalizedWord,
			enabled: true,
		}));

		return composeSnapshot({
			builtins: rulesOfActiveSets(disabled),
			userRules: ruleRead.rules,
			keepWords,
			revision: meta?.revision ?? 0,
		});
	}

	async function snapshot(): Promise<OverlaySnapshot> {
		if (cached !== null) {
			return cached;
		}

		const generation = cacheGeneration;

		try {
			const next = await load();

			if (generation === cacheGeneration) {
				cached = next;
			}

			return next;
		} catch (error) {
			// The cache stays empty so the next request reads again: a storage failure that outlives
			// one request must not disable the overlay for the rest of the session.
			await reportFailure(error);

			return EMPTY_SNAPSHOT;
		}
	}

	async function reportFailure(error: unknown): Promise<void> {
		try {
			await repository.recordError(messageOf(error));
		} catch {
			// A failure that cannot be recorded still cannot cost the user a translation.
		}
	}

	function invalidate(): void {
		cacheGeneration += 1;
		cached = null;
	}

	function builtinDiagnostics(): string[] {
		return builtinOutcome().rejected.map((entry) => `${entry.setId}: ${entry.message}`);
	}

	async function listSets(pair?: LanguagePair): Promise<DictionaryBuiltinSetEntry[]> {
		let disabled: ReadonlySet<string> = EMPTY_DISABLED;

		try {
			disabled = await disabledSetIds();
		} catch {
			// The shipped default stays on screen with the switch readable again once the store answers:
			// a cached snapshot built from a state this read could not confirm is dropped with it.
			invalidate();

			return setsOf(pair).map((set) => viewOf(set, EMPTY_DISABLED));
		}

		return setsOf(pair).map((set) => viewOf(set, disabled));
	}

	async function listRules(pair: LanguagePair): Promise<DictionaryRuleList> {
		const diagnostics = builtinDiagnostics();
		let userRules: readonly OverlayRule[] = [];
		let disabled = EMPTY_DISABLED;

		try {
			const read = await repository.listRules(pair);

			userRules = read.rules;
			diagnostics.push(...read.rejected);
			disabled = await disabledSetIds();
		} catch (error) {
			// The built-in list is still worth showing when the user store cannot be read.
			diagnostics.push(messageOf(error));
		}

		const sets = setsOf(pair).map((set) => viewOf(set, disabled));
		const words: DictionaryBuiltinWordView[] = [];
		const views: DictionaryRuleView[] = [];
		const builtinsByKey = new Map<string, OverlayRule>();
		const userRulesByKey = new Map(userRules.map((rule) => [ruleKey(rule), rule]));

		for (const set of setsOf(pair)) {
			for (const rule of set.rules) {
				words.push({
					setId: set.id,
					source: rule.source,
					target: rule.target,
					overriddenBy: userRulesByKey.get(ruleKey(rule)) ?? null,
				});
			}

			if (disabled.has(set.id)) {
				continue;
			}

			for (const rule of set.rules) {
				builtinsByKey.set(ruleKey(rule), rule);
			}
		}

		for (const rule of userRules) {
			views.push({ rule, overriddenBuiltin: builtinsByKey.get(ruleKey(rule)) ?? null });
		}

		views.sort((left, right) => compareText(ruleKey(left.rule), ruleKey(right.rule)));

		return { sets, words, rules: views, diagnostics };
	}

	async function addRule(draft: DictionaryRuleDraft): Promise<OverlayRule> {
		const now = Date.now();
		const rule: OverlayRule = {
			id: generateIdentifier(),
			schemaVersion: OVERLAY_SCHEMA_VERSION,
			sourceLanguage: draft.sourceLanguage,
			targetLanguage: draft.targetLanguage,
			normalizedSource: normalizeRuleSource(draft.source),
			source: draft.source,
			target: draft.target,
			caseSensitive: draft.caseSensitive ?? false,
			boundary: draft.boundary ?? 'whole_term',
			targetCase: draft.targetCase ?? 'fixed',
			enabled: draft.enabled ?? true,
			origin: 'user',
			priority: draft.priority ?? 0,
			createdAt: now,
			updatedAt: now,
		};

		const { rule: stored } = await repository.saveRule({ rule });

		invalidate();

		return stored;
	}

	async function editRule(
		previous: OverlayRule,
		changes: DictionaryRuleChanges,
	): Promise<OverlayRule> {
		const source = changes.source ?? previous.source;
		const rule: OverlayRule = {
			...previous,
			source,
			target: changes.target ?? previous.target,
			caseSensitive: changes.caseSensitive ?? previous.caseSensitive,
			boundary: changes.boundary ?? previous.boundary,
			targetCase: changes.targetCase ?? previous.targetCase,
			enabled: changes.enabled ?? previous.enabled,
			priority: changes.priority ?? previous.priority,
			normalizedSource: normalizeRuleSource(source),
			origin: 'user',
			updatedAt: Date.now(),
		};

		// Rows are keyed by the term, so editing the term moves the row rather than leaving the
		// previous override behind.
		const { rule: stored } = await repository.saveRule({
			rule,
			replaces: dictionaryRuleKeyOf(previous),
		});

		invalidate();

		return stored;
	}

	// A built-in is never written to storage, so refusing here is what makes "attempts to modify or
	// delete a built-in" an error rather than a silent no-op.
	async function removeRule(rule: OverlayRule): Promise<boolean> {
		if (rule.origin !== 'user') {
			throw createStorageError(
				'invalid-argument',
				`A "${rule.origin}" rule cannot be deleted from user storage.`,
			);
		}

		const { deleted } = await repository.deleteRule({
			sourceLanguage: rule.sourceLanguage,
			targetLanguage: rule.targetLanguage,
			normalizedSource: rule.normalizedSource,
		});

		if (deleted) {
			invalidate();
		}

		return deleted;
	}

	// The answer is the set list of the direction the toggled set belongs to, because that is the
	// list the interface is showing.
	async function setSetEnabled(input: {
		setId: string;
		enabled: boolean;
	}): Promise<DictionaryBuiltinSetEntry[]> {
		const set = builtinOutcome().sets.find((candidate) => candidate.id === input.setId);

		if (set === undefined) {
			// Reachable only from a screen opened before an update removed the set, so the answer is
			// written for the user rather than with the identifier they cannot see anywhere else.
			throw createStorageError(
				'invalid-argument',
				'That built-in dictionary is no longer included.',
			);
		}

		await repository.setSetEnabled({ setId: set.id, enabled: input.enabled });

		invalidate();

		return listSets({ sourceLanguage: set.sourceLanguage, targetLanguage: set.targetLanguage });
	}

	async function keepDictionaryView(id: string): Promise<KeepDictionaryView> {
		const dictionaries = await repository.listKeepDictionaries();
		const dictionary = dictionaries.find((entry) => entry.id === id);

		if (dictionary === undefined) {
			throw createStorageError('invalid-argument', 'That dictionary no longer exists.');
		}

		const words = await repository.listKeepWords(dictionary.id);

		return {
			id: dictionary.id,
			name: dictionary.name,
			enabled: dictionary.enabled,
			words: words.map((word) => ({ id: word.id, word: word.word })),
		};
	}

	async function listKeepDictionaries(): Promise<KeepDictionaryView[]> {
		const [dictionaries, words] = await Promise.all([
			repository.listKeepDictionaries(),
			repository.listKeepWords(),
		]);

		return dictionaries.map((dictionary) => ({
			id: dictionary.id,
			name: dictionary.name,
			enabled: dictionary.enabled,
			words: words
				.filter((word) => word.dictionaryId === dictionary.id)
				.map((word) => ({ id: word.id, word: word.word })),
		}));
	}

	async function createKeepDictionary(name: string): Promise<KeepDictionaryView> {
		const draft: KeepDictionaryDraft = { id: generateIdentifier(), name };
		const dictionary = await repository.createKeepDictionary(draft);
		invalidate();

		return {
			id: dictionary.id,
			name: dictionary.name,
			enabled: dictionary.enabled,
			words: [],
		};
	}

	async function deleteKeepDictionary(id: string): Promise<boolean> {
		const deleted = await repository.deleteKeepDictionary(id);

		if (deleted) {
			invalidate();
		}

		return deleted;
	}

	async function setKeepDictionaryEnabled(
		id: string,
		enabled: boolean,
	): Promise<KeepDictionaryView> {
		const dictionary = await repository.setKeepDictionaryEnabled(id, enabled);
		invalidate();

		return {
			id: dictionary.id,
			name: dictionary.name,
			enabled: dictionary.enabled,
			words: (await repository.listKeepWords(dictionary.id)).map((word) => ({
				id: word.id,
				word: word.word,
			})),
		};
	}

	async function addKeepWord(dictionaryId: string, word: string): Promise<KeepDictionaryView> {
		await repository.addKeepWord({ id: generateIdentifier(), dictionaryId, word });
		invalidate();

		return keepDictionaryView(dictionaryId);
	}

	async function updateKeepWord(
		dictionaryId: string,
		wordId: string,
		word: string,
	): Promise<KeepDictionaryView> {
		await repository.updateKeepWord(dictionaryId, wordId, word);
		invalidate();

		return keepDictionaryView(dictionaryId);
	}

	async function deleteKeepWord(dictionaryId: string, wordId: string): Promise<KeepDictionaryView> {
		await repository.deleteKeepWord(dictionaryId, wordId);
		invalidate();

		return keepDictionaryView(dictionaryId);
	}

	function isOverridingBuiltin(rule: OverlayRule): boolean {
		return rule.origin === 'user' && activeBuiltinKeys().has(ruleKey(rule));
	}

	// Built-in rule ids come from a manifest, so they are stable across restarts and can be
	// recognised without a read: the answer decides whether a write is refused as read-only or
	// reported as a row that has gone.
	function ownsBuiltinRule(id: string): boolean {
		return builtinOutcome().sets.some((set) => set.rules.some((rule) => rule.id === id));
	}

	// A phrase whose set is switched off has nothing for the user row to replace, so the row says
	// "remove" rather than promising a restore that would not be visible.
	function activeBuiltinKeys(): Set<string> {
		const keys = new Set<string>();

		for (const set of builtinOutcome().sets) {
			if (knownDisabled.has(set.id)) {
				continue;
			}

			for (const rule of set.rules) {
				keys.add(ruleKey(rule));
			}
		}

		return keys;
	}

	return {
		snapshot,
		listRules,
		addRule,
		editRule,
		removeRule,
		isOverridingBuiltin,
		ownsBuiltinRule,
		listSets,
		setSetEnabled,
		listKeepDictionaries,
		createKeepDictionary,
		deleteKeepDictionary,
		setKeepDictionaryEnabled,
		addKeepWord,
		updateKeepWord,
		deleteKeepWord,
	};
}

const EMPTY_DISABLED = new Set<string>();

function inPair(set: BuiltinSetRecord, pair: LanguagePair): boolean {
	return set.sourceLanguage === pair.sourceLanguage && set.targetLanguage === pair.targetLanguage;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function compareText(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}
