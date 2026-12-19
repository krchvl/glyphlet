import { normalizeRuleSource } from '@/overlay/normalize';
import { EMPTY_SNAPSHOT, composeSnapshot } from '@/overlay/snapshot';
import { ruleKey } from '@/overlay/selector';
import { OVERLAY_SCHEMA_VERSION } from '@/overlay/types';
import { loadBuiltinOverlays } from '@/overlay/builtin/registry';
import type { DictionaryBuiltinSetEntry } from '@/shared/messaging';
import type { BuiltinSetRecord } from '@/overlay/builtin/registry';
import type { DictionaryRepository, StoredRule } from './dictionary-repository';
import type { LanguagePair } from '@/overlay/selector';
import type {
	OverlayBoundary,
	OverlayRule,
	OverlaySnapshot,
	OverlayTargetCase,
} from '@/overlay/types';

import { generateIdentifier } from '@/shared/messaging';

import { createStorageError } from '@/background/storage/storage-errors';
import { dictionaryRuleKeyOf } from './dictionary-database';
import type { UserDictionaryRecord } from './dictionary-database';

export type DictionaryRuleDraft = {
	sourceLanguage: string;
	targetLanguage: string;
	source: string;
	target: string;
	caseSensitive?: boolean;
	boundary?: OverlayBoundary;
	targetCase?: OverlayTargetCase;
	enabled?: boolean;
	suppressed?: boolean;
	priority?: number;
};

export type DictionaryRuleChanges = Partial<
	Omit<DictionaryRuleDraft, 'sourceLanguage' | 'targetLanguage'>
>;

// The user's own row, kept next to the shipped phrase it stands in for so the interface can say
// "replaces a built-in phrase" and name the restore that removing it performs.
export type DictionaryRuleView = {
	rule: StoredRule;
	overriddenBuiltin: OverlayRule | null;
};

export type DictionaryBuiltinWordView = {
	setId: string;
	source: string;
	target: string;
	overriddenBy: StoredRule | null;
};

export type DictionaryRuleList = {
	sets: readonly DictionaryBuiltinSetEntry[];
	words: readonly DictionaryBuiltinWordView[];
	rules: readonly DictionaryRuleView[];
	diagnostics: readonly string[];
};

export type UserDictionaryWordView = {
	id: string;
	source: string;
	target: string;
	enabled: boolean;
};

export type UserDictionaryView = {
	id: string;
	name: string;
	enabled: boolean;
	sourceLanguage: string;
	targetLanguage: string;
	words: readonly UserDictionaryWordView[];
};

export type DictionaryManager = {
	// Never rejects: the translation path awaits this on every request, and a dictionary problem
	// must not cost the user a translation (dictionaries.md §10).
	snapshot: () => Promise<OverlaySnapshot>;
	listRules: (pair: LanguagePair) => Promise<DictionaryRuleList>;
	addRule: (draft: DictionaryRuleDraft) => Promise<StoredRule>;
	editRule: (previous: StoredRule, changes: DictionaryRuleChanges) => Promise<StoredRule>;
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
	listUserDictionaries: () => Promise<UserDictionaryView[]>;
	createUserDictionary: (
		name: string,
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<UserDictionaryView>;
	deleteUserDictionary: (id: string) => Promise<boolean>;
	setUserDictionaryEnabled: (id: string, enabled: boolean) => Promise<UserDictionaryView>;
	addUserDictionaryWord: (
		dictionaryId: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryView>;
	updateUserDictionaryWord: (
		dictionaryId: string,
		wordId: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryView>;
	deleteUserDictionaryWord: (dictionaryId: string, wordId: string) => Promise<UserDictionaryView>;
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
			repository.listUserDictionaries(),
		]);
		const activeDictionaries = new Set(
			dictionaries.filter((dictionary) => dictionary.enabled).map((dictionary) => dictionary.id),
		);
		const userRules = ruleRead.rules.filter(
			(rule) => rule.dictionaryId === null || activeDictionaries.has(rule.dictionaryId),
		);
		const suppressedKeys = new Set(
			userRules.filter((rule) => rule.suppressed).map((rule) => ruleKey(rule)),
		);

		return composeSnapshot({
			builtins: rulesOfActiveSets(disabled).filter((rule) => !suppressedKeys.has(ruleKey(rule))),
			userRules: userRules.filter((rule) => !rule.suppressed),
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
		let userRules: readonly StoredRule[] = [];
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

	async function addRule(draft: DictionaryRuleDraft): Promise<StoredRule> {
		const now = Date.now();
		const rule: OverlayRule & { suppressed: boolean } = {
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
			suppressed: draft.suppressed ?? false,
			origin: 'user',
			priority: draft.priority ?? 0,
			createdAt: now,
			updatedAt: now,
		};

		const { rule: stored } = await repository.saveRule({ rule, dictionaryId: null });

		invalidate();

		return stored;
	}

	async function editRule(
		previous: StoredRule,
		changes: DictionaryRuleChanges,
	): Promise<StoredRule> {
		const source = changes.source ?? previous.source;
		const rule: OverlayRule & { suppressed: boolean } = {
			...previous,
			source,
			target: changes.target ?? previous.target,
			caseSensitive: changes.caseSensitive ?? previous.caseSensitive,
			boundary: changes.boundary ?? previous.boundary,
			targetCase: changes.targetCase ?? previous.targetCase,
			enabled: changes.enabled ?? previous.enabled,
			suppressed: changes.suppressed ?? previous.suppressed,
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
			dictionaryId: previous.dictionaryId,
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

	async function requireUserDictionary(id: string): Promise<UserDictionaryRecord> {
		const dictionaries = await repository.listUserDictionaries();
		const dictionary = dictionaries.find((entry) => entry.id === id);

		if (dictionary === undefined) {
			throw createStorageError('invalid-argument', 'That dictionary no longer exists.');
		}

		return dictionary;
	}

	async function requireDictionaryWord(dictionaryId: string, wordId: string): Promise<StoredRule> {
		const rule = await repository.getRuleById(wordId);

		if (rule === null || rule.dictionaryId !== dictionaryId) {
			throw createStorageError('invalid-argument', 'That word no longer exists.');
		}

		return rule;
	}

	function toUserDictionaryView(
		dictionary: UserDictionaryRecord,
		rules: readonly StoredRule[],
	): UserDictionaryView {
		const words = rules
			.filter((rule) => rule.dictionaryId === dictionary.id)
			.map((rule) => ({
				id: rule.id,
				source: rule.source,
				target: rule.target,
				enabled: rule.enabled,
			}))
			.sort((left, right) => compareText(left.source, right.source));

		return {
			id: dictionary.id,
			name: dictionary.name,
			enabled: dictionary.enabled,
			sourceLanguage: dictionary.sourceLanguage,
			targetLanguage: dictionary.targetLanguage,
			words,
		};
	}

	async function userDictionaryView(id: string): Promise<UserDictionaryView> {
		const dictionary = await requireUserDictionary(id);
		const read = await repository.listRules({
			sourceLanguage: dictionary.sourceLanguage,
			targetLanguage: dictionary.targetLanguage,
		});

		return toUserDictionaryView(dictionary, read.rules);
	}

	async function listUserDictionaries(): Promise<UserDictionaryView[]> {
		const [dictionaries, read] = await Promise.all([
			repository.listUserDictionaries(),
			repository.listRules(),
		]);

		return dictionaries.map((dictionary) => toUserDictionaryView(dictionary, read.rules));
	}

	async function createUserDictionary(
		name: string,
		sourceLanguage: string,
		targetLanguage: string,
	): Promise<UserDictionaryView> {
		const dictionary = await repository.createUserDictionary({
			id: generateIdentifier(),
			name,
			sourceLanguage,
			targetLanguage,
		});

		invalidate();

		return toUserDictionaryView(dictionary, []);
	}

	async function deleteUserDictionary(id: string): Promise<boolean> {
		const deleted = await repository.deleteUserDictionary(id);

		if (deleted) {
			invalidate();
		}

		return deleted;
	}

	async function setUserDictionaryEnabled(
		id: string,
		enabled: boolean,
	): Promise<UserDictionaryView> {
		const dictionary = await repository.setUserDictionaryEnabled(id, enabled);
		invalidate();

		return userDictionaryView(dictionary.id);
	}

	async function addUserDictionaryWord(
		dictionaryId: string,
		source: string,
		target: string,
	): Promise<UserDictionaryView> {
		const dictionary = await requireUserDictionary(dictionaryId);
		const now = Date.now();
		const rule: OverlayRule = {
			id: generateIdentifier(),
			schemaVersion: OVERLAY_SCHEMA_VERSION,
			sourceLanguage: dictionary.sourceLanguage,
			targetLanguage: dictionary.targetLanguage,
			normalizedSource: normalizeRuleSource(source),
			source,
			target,
			caseSensitive: false,
			boundary: 'whole_term',
			targetCase: 'fixed',
			enabled: true,
			origin: 'user',
			priority: 0,
			createdAt: now,
			updatedAt: now,
		};

		await repository.saveRule({ rule, dictionaryId: dictionary.id });
		invalidate();

		return userDictionaryView(dictionary.id);
	}

	async function updateUserDictionaryWord(
		dictionaryId: string,
		wordId: string,
		source: string,
		target: string,
	): Promise<UserDictionaryView> {
		const existing = await requireDictionaryWord(dictionaryId, wordId);
		const rule: OverlayRule = {
			...existing,
			normalizedSource: normalizeRuleSource(source),
			source,
			target,
			updatedAt: Date.now(),
		};

		await repository.saveRule({
			rule,
			replaces: dictionaryRuleKeyOf(existing),
			dictionaryId,
		});
		invalidate();

		return userDictionaryView(dictionaryId);
	}

	async function deleteUserDictionaryWord(
		dictionaryId: string,
		wordId: string,
	): Promise<UserDictionaryView> {
		const existing = await requireDictionaryWord(dictionaryId, wordId);

		await repository.deleteRule({
			sourceLanguage: existing.sourceLanguage,
			targetLanguage: existing.targetLanguage,
			normalizedSource: existing.normalizedSource,
		});
		invalidate();

		return userDictionaryView(dictionaryId);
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
		listUserDictionaries,
		createUserDictionary,
		deleteUserDictionary,
		setUserDictionaryEnabled,
		addUserDictionaryWord,
		updateUserDictionaryWord,
		deleteUserDictionaryWord,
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
