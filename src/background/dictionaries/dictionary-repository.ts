import { normalizeRuleSource } from '@/overlay/normalize';
import { OVERLAY_BOUNDARIES, OVERLAY_SCHEMA_VERSION, OVERLAY_TARGET_CASES } from '@/overlay/types';
import type { LanguagePair } from '@/overlay/selector';
import type { OverlayRule } from '@/overlay/types';
import { DICTIONARY_NAME_MAX_LENGTH } from '@/shared/messaging';

import {
	isConstraintError,
	requestToPromise,
	transactionDone,
} from '@/background/storage/model-database';
import { createStorageError, rethrowWithQuotaCode } from '@/background/storage/storage-errors';

import {
	DICTIONARY_META_SCOPE,
	DICTIONARY_META_STORE,
	DICTIONARY_RULE_STORE,
	DICTIONARY_SET_STORE,
	USER_DICTIONARY_STORE,
	type DictionaryMetaRecord,
	type DictionaryRuleKey,
	type DictionaryRuleRecord,
	type DictionarySetRecord,
	type UserDictionaryRecord,
} from './dictionary-database';

export type StoredRule = OverlayRule & { dictionaryId: string | null; suppressed: boolean };

export type DictionaryRuleRead = {
	rules: StoredRule[];
	rejected: string[];
};

export type DictionaryRuleWrite = {
	rule: StoredRule;
	revision: number;
};

// "replaces" is the key the stored rule occupies before the write. Editing the term moves the row,
// and the old key has to go with it: a leftover row keeps overriding a built-in the user has
// already stopped claiming.
export type SaveDictionaryRuleInput = {
	rule: OverlayRule & { suppressed?: boolean };
	replaces?: DictionaryRuleKey;
	dictionaryId?: string | null;
};

export type DeleteDictionaryRuleInput = {
	sourceLanguage: string;
	targetLanguage: string;
	normalizedSource: string;
};

export type SetEnabledInput = {
	setId: string;
	enabled: boolean;
};

export type UserDictionaryDraft = Pick<
	UserDictionaryRecord,
	'id' | 'name' | 'sourceLanguage' | 'targetLanguage'
>;

export type DictionaryRepository = {
	listRules: (pair?: LanguagePair) => Promise<DictionaryRuleRead>;
	getRule: (pair: LanguagePair, normalizedSource: string) => Promise<StoredRule | null>;
	getRuleById: (id: string) => Promise<StoredRule | null>;
	readMeta: () => Promise<DictionaryMetaRecord | null>;
	listSetStates: () => Promise<DictionarySetRecord[]>;
	listUserDictionaries: () => Promise<UserDictionaryRecord[]>;
	createUserDictionary: (input: UserDictionaryDraft) => Promise<UserDictionaryRecord>;
	deleteUserDictionary: (id: string) => Promise<boolean>;
	setUserDictionaryEnabled: (id: string, enabled: boolean) => Promise<UserDictionaryRecord>;
	setSetEnabled: (input: SetEnabledInput) => Promise<{ enabled: boolean; revision: number }>;
	saveRule: (input: SaveDictionaryRuleInput) => Promise<DictionaryRuleWrite>;
	deleteRule: (input: DeleteDictionaryRuleInput) => Promise<{ deleted: boolean; revision: number }>;
	recordError: (message: string) => Promise<void>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string | null {
	return typeof value === 'string' && value.length > 0 ? value : null;
}

function isOneOf<T extends string>(value: unknown, values: readonly T[]): value is T {
	return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function timeOf(value: unknown): number | null {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// A stored row is either exactly what the user saved or it is dropped: defaulting a missing flag
// would apply a rule under conditions the user never set.
export function ruleFromRecord(value: unknown): StoredRule | null {
	if (!isRecord(value)) {
		return null;
	}

	const id = textOf(value.id);
	const sourceLanguage = textOf(value.sourceLanguage);
	const targetLanguage = textOf(value.targetLanguage);
	const source = textOf(value.source);
	const target = textOf(value.target);
	const normalizedSource = textOf(value.normalizedSource);
	const createdAt = timeOf(value.createdAt);
	const updatedAt = timeOf(value.updatedAt);
	const dictionaryId =
		value.dictionaryId === undefined || value.dictionaryId === null
			? null
			: textOf(value.dictionaryId);
	const suppressed = value.suppressed === undefined ? false : value.suppressed;

	if (
		id === null ||
		sourceLanguage === null ||
		targetLanguage === null ||
		source === null ||
		target === null ||
		normalizedSource === null ||
		createdAt === null ||
		updatedAt === null
	) {
		return null;
	}

	if (value.dictionaryId !== undefined && value.dictionaryId !== null && dictionaryId === null) {
		return null;
	}

	if (value.schemaVersion !== OVERLAY_SCHEMA_VERSION) {
		return null;
	}

	if (typeof value.caseSensitive !== 'boolean' || typeof value.enabled !== 'boolean') {
		return null;
	}

	if (typeof suppressed !== 'boolean') {
		return null;
	}

	const boundary = value.boundary;
	const targetCase = value.targetCase;

	if (!isOneOf(boundary, OVERLAY_BOUNDARIES) || !isOneOf(targetCase, OVERLAY_TARGET_CASES)) {
		return null;
	}

	const priority = value.priority;

	if (typeof priority !== 'number' || !Number.isSafeInteger(priority) || priority < 0) {
		return null;
	}

	// The composite key is the normalized source, so a row whose key no longer matches its term
	// would override a different phrase than the one it displays.
	if (normalizedSource !== normalizeRuleSource(source)) {
		return null;
	}

	return {
		id,
		schemaVersion: OVERLAY_SCHEMA_VERSION,
		sourceLanguage,
		targetLanguage,
		normalizedSource,
		source,
		target,
		caseSensitive: value.caseSensitive,
		boundary,
		targetCase,
		enabled: value.enabled,
		suppressed,
		origin: 'user',
		priority,
		dictionaryId,
		createdAt,
		updatedAt,
	};
}

function recordFromRule(
	rule: OverlayRule & { suppressed?: boolean },
	dictionaryId: string | null,
): DictionaryRuleRecord {
	return {
		sourceLanguage: rule.sourceLanguage,
		targetLanguage: rule.targetLanguage,
		normalizedSource: rule.normalizedSource,
		id: rule.id,
		schemaVersion: rule.schemaVersion,
		source: rule.source,
		target: rule.target,
		caseSensitive: rule.caseSensitive,
		boundary: rule.boundary,
		targetCase: rule.targetCase,
		enabled: rule.enabled,
		suppressed: rule.suppressed ?? false,
		priority: rule.priority,
		dictionaryId,
		createdAt: rule.createdAt,
		updatedAt: rule.updatedAt,
	};
}

function sameKey(left: DictionaryRuleKey, right: DictionaryRuleKey): boolean {
	return left[0] === right[0] && left[1] === right[1] && left[2] === right[2];
}

function assertLanguageTag(value: string, name: string): string {
	if (value.length === 0 || /\s/.test(value)) {
		throw createStorageError(
			'invalid-argument',
			`"${name}" must be a non-empty language tag without whitespace.`,
		);
	}

	return value;
}

function assertIdentifier(value: string, name: string): string {
	if (value.trim().length === 0) {
		throw createStorageError('invalid-argument', `"${name}" must name a dictionary set.`);
	}

	return value.trim();
}

function assertName(value: string): string {
	const name = value.trim();

	if (name.length === 0 || name.length > DICTIONARY_NAME_MAX_LENGTH) {
		throw createStorageError(
			'invalid-argument',
			`A dictionary name must contain 1 to ${DICTIONARY_NAME_MAX_LENGTH} characters.`,
		);
	}

	return name;
}

function assertTerm(value: string, name: string): string {
	if (value.trim().length === 0) {
		throw createStorageError('invalid-argument', `"${name}" must contain a non-whitespace term.`);
	}

	return value;
}

function assertTime(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value < 0) {
		throw createStorageError(
			'invalid-argument',
			`"${name}" must be a non-negative safe integer; received ${value}.`,
		);
	}

	return value;
}

function assertFlag(value: boolean, name: string): boolean {
	if (typeof value !== 'boolean') {
		throw createStorageError('invalid-argument', `"${name}" must be a boolean.`);
	}

	return value;
}

function duplicateRule(rule: OverlayRule, row: DictionaryRuleRecord): Error {
	return createStorageError(
		'rule-exists',
		`Pair "${rule.sourceLanguage} → ${rule.targetLanguage}" already has a rule for this term.`,
		{ pair: [rule.sourceLanguage, rule.targetLanguage], id: row.id },
	);
}

function assertSavable(rule: OverlayRule): OverlayRule {
	if (rule.origin !== 'user') {
		throw createStorageError(
			'invalid-argument',
			`A "${rule.origin}" rule cannot be stored as a user rule.`,
		);
	}

	if (textOf(rule.id) === null) {
		throw createStorageError('invalid-argument', 'A stored rule must have a non-empty id.');
	}

	assertLanguageTag(rule.sourceLanguage, 'sourceLanguage');
	assertLanguageTag(rule.targetLanguage, 'targetLanguage');
	assertTerm(rule.source, 'source');
	assertTerm(rule.target, 'target');
	assertFlag(rule.caseSensitive, 'caseSensitive');
	assertFlag(rule.enabled, 'enabled');

	if (!isOneOf(rule.boundary, OVERLAY_BOUNDARIES)) {
		throw createStorageError('invalid-argument', `Unknown boundary "${rule.boundary}".`);
	}

	if (!isOneOf(rule.targetCase, OVERLAY_TARGET_CASES)) {
		throw createStorageError('invalid-argument', `Unknown targetCase "${rule.targetCase}".`);
	}

	assertTime(rule.priority, 'priority');
	assertTime(rule.createdAt, 'createdAt');
	assertTime(rule.updatedAt, 'updatedAt');

	return rule;
}

export function createDictionaryRepository(db: IDBDatabase): DictionaryRepository {
	async function listRules(pair?: LanguagePair): Promise<DictionaryRuleRead> {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readonly');
		const store = tx.objectStore(DICTIONARY_RULE_STORE);

		// The key path is [sourceLanguage, targetLanguage, normalizedSource], and an array key
		// sorts after every string, so [pair, []] bounds the scan without listing other pairs.
		const range = pair
			? IDBKeyRange.bound(
					[pair.sourceLanguage, pair.targetLanguage, ''],
					[pair.sourceLanguage, pair.targetLanguage, []],
					false,
					true,
				)
			: null;

		const rows = await requestToPromise<unknown[]>(store.getAll(range));
		const rules: StoredRule[] = [];
		const rejected: string[] = [];

		for (const row of rows) {
			const rule = ruleFromRecord(row);

			if (rule === null) {
				rejected.push(describeRow(row));
				continue;
			}

			rules.push(rule);
		}

		return { rules, rejected };
	}

	async function getRule(pair: LanguagePair, normalizedSource: string): Promise<StoredRule | null> {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readonly');

		const row = await requestToPromise<unknown>(
			tx
				.objectStore(DICTIONARY_RULE_STORE)
				.get([pair.sourceLanguage, pair.targetLanguage, normalizedSource]),
		);

		return row === undefined ? null : ruleFromRecord(row);
	}

	async function getRuleById(idValue: string): Promise<StoredRule | null> {
		const id = assertIdentifier(idValue, 'id');
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readonly');

		const row = await requestToPromise<unknown>(
			tx.objectStore(DICTIONARY_RULE_STORE).index('id').get(id),
		);

		return row === undefined ? null : ruleFromRecord(row);
	}

	async function readMeta(): Promise<DictionaryMetaRecord | null> {
		const tx = db.transaction(DICTIONARY_META_STORE, 'readonly');

		const meta = await requestToPromise<DictionaryMetaRecord | undefined>(
			tx.objectStore(DICTIONARY_META_STORE).get(DICTIONARY_META_SCOPE),
		);

		return meta ?? null;
	}

	async function listSetStates(): Promise<DictionarySetRecord[]> {
		const tx = db.transaction(DICTIONARY_SET_STORE, 'readonly');

		const rows = await requestToPromise<unknown[]>(tx.objectStore(DICTIONARY_SET_STORE).getAll());

		// A row this version cannot read is dropped rather than guessed at: guessing the state of a
		// shipped set would apply or withhold phrases the user never chose.
		return rows.filter(isSetRecord);
	}

	async function listUserDictionaries(): Promise<UserDictionaryRecord[]> {
		const tx = db.transaction(USER_DICTIONARY_STORE, 'readonly');
		const rows = await requestToPromise<unknown[]>(tx.objectStore(USER_DICTIONARY_STORE).getAll());

		return rows
			.filter(isUserDictionaryRecord)
			.sort((left, right) => left.name.localeCompare(right.name));
	}

	async function createUserDictionary(input: UserDictionaryDraft): Promise<UserDictionaryRecord> {
		const id = assertIdentifier(input.id, 'dictionaryId');
		const name = assertName(input.name);
		const sourceLanguage = assertLanguageTag(input.sourceLanguage, 'sourceLanguage');
		const targetLanguage = assertLanguageTag(input.targetLanguage, 'targetLanguage');

		if (sourceLanguage === targetLanguage) {
			throw createStorageError('invalid-argument', 'A dictionary needs two different languages.');
		}

		const now = Date.now();
		const dictionary: UserDictionaryRecord = {
			id,
			name,
			sourceLanguage,
			targetLanguage,
			enabled: true,
			createdAt: now,
			updatedAt: now,
		};
		const tx = db.transaction([USER_DICTIONARY_STORE, DICTIONARY_META_STORE], 'readwrite');
		const dictionaries = tx.objectStore(USER_DICTIONARY_STORE);
		const meta = tx.objectStore(DICTIONARY_META_STORE);
		const [existing, metaRecord] = await Promise.all([
			requestToPromise<unknown>(dictionaries.get(id)),
			requestToPromise<DictionaryMetaRecord | undefined>(meta.get(DICTIONARY_META_SCOPE)),
		]);

		if (existing !== undefined) {
			throw createStorageError('rule-exists', 'A dictionary with this identifier already exists.');
		}

		dictionaries.put(dictionary);
		const updatedAt = Date.now();
		meta.put({
			scope: DICTIONARY_META_SCOPE,
			revision: (metaRecord?.revision ?? 0) + 1,
			updatedAt,
		} satisfies DictionaryMetaRecord);
		await transactionDone(tx).catch((error) =>
			rethrowWithQuotaCode(error, 'Failed to create the dictionary.'),
		);

		return dictionary;
	}

	// The dictionary row and the rules it owns leave in one transaction: a dictionary that outlived
	// its rules would keep applying translations the user believes they deleted.
	async function deleteUserDictionary(idValue: string): Promise<boolean> {
		const id = assertIdentifier(idValue, 'dictionaryId');
		const tx = db.transaction(
			[USER_DICTIONARY_STORE, DICTIONARY_RULE_STORE, DICTIONARY_META_STORE],
			'readwrite',
		);
		const dictionaries = tx.objectStore(USER_DICTIONARY_STORE);
		const rules = tx.objectStore(DICTIONARY_RULE_STORE);
		const meta = tx.objectStore(DICTIONARY_META_STORE);
		const [existing, ruleKeys, metaRecord] = await Promise.all([
			requestToPromise<unknown>(dictionaries.get(id)),
			requestToPromise<IDBValidKey[]>(rules.index('dictionaryId').getAllKeys(id)),
			requestToPromise<DictionaryMetaRecord | undefined>(meta.get(DICTIONARY_META_SCOPE)),
		]);

		if (existing === undefined) {
			return false;
		}

		dictionaries.delete(id);
		for (const key of ruleKeys) {
			rules.delete(key);
		}

		const updatedAt = Date.now();
		meta.put({
			scope: DICTIONARY_META_SCOPE,
			revision: (metaRecord?.revision ?? 0) + 1,
			updatedAt,
		} satisfies DictionaryMetaRecord);
		await transactionDone(tx).catch((error) =>
			rethrowWithQuotaCode(error, 'Failed to delete the dictionary.'),
		);

		return true;
	}

	async function setUserDictionaryEnabled(
		idValue: string,
		enabledValue: boolean,
	): Promise<UserDictionaryRecord> {
		const id = assertIdentifier(idValue, 'dictionaryId');
		const enabled = assertFlag(enabledValue, 'enabled');
		const tx = db.transaction([USER_DICTIONARY_STORE, DICTIONARY_META_STORE], 'readwrite');
		const dictionaries = tx.objectStore(USER_DICTIONARY_STORE);
		const meta = tx.objectStore(DICTIONARY_META_STORE);
		const [raw, metaRecord] = await Promise.all([
			requestToPromise<unknown>(dictionaries.get(id)),
			requestToPromise<DictionaryMetaRecord | undefined>(meta.get(DICTIONARY_META_SCOPE)),
		]);
		const existing = isUserDictionaryRecord(raw) ? raw : null;

		if (existing === null) {
			throw createStorageError('invalid-argument', 'That dictionary no longer exists.');
		}

		if (existing.enabled === enabled) {
			return existing;
		}

		const updatedAt = Date.now();
		const dictionary = { ...existing, enabled, updatedAt };
		dictionaries.put(dictionary);
		meta.put({
			scope: DICTIONARY_META_SCOPE,
			revision: (metaRecord?.revision ?? 0) + 1,
			updatedAt,
		} satisfies DictionaryMetaRecord);
		await transactionDone(tx).catch((error) =>
			rethrowWithQuotaCode(error, 'Failed to update the dictionary.'),
		);

		return dictionary;
	}

	// Turning a set back on removes its row instead of writing "on", so the default stays "no row
	// means shipped and active". A repeat of the state already stored bumps nothing: an unchanged
	// switch must not invalidate every cached translation of every page.
	async function setSetEnabled(
		input: SetEnabledInput,
	): Promise<{ enabled: boolean; revision: number }> {
		const setId = assertIdentifier(input.setId, 'setId');
		const enabled = assertFlag(input.enabled, 'enabled');

		const tx = db.transaction([DICTIONARY_SET_STORE, DICTIONARY_META_STORE], 'readwrite');
		const sets = tx.objectStore(DICTIONARY_SET_STORE);
		const meta = tx.objectStore(DICTIONARY_META_STORE);

		const [existing, metaRecord] = await Promise.all([
			requestToPromise<unknown>(sets.get(setId)),
			requestToPromise<DictionaryMetaRecord | undefined>(meta.get(DICTIONARY_META_SCOPE)),
		]);

		const revision = metaRecord?.revision ?? 0;
		const stored = isSetRecord(existing) ? existing.enabled : true;

		if (stored === enabled) {
			return { enabled, revision };
		}

		const updatedAt = Date.now();

		if (enabled) {
			sets.delete(setId);
		} else {
			sets.put({ setId, enabled, updatedAt } satisfies DictionarySetRecord);
		}

		const next = revision + 1;

		meta.put({
			scope: DICTIONARY_META_SCOPE,
			revision: next,
			updatedAt,
		} satisfies DictionaryMetaRecord);

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, 'Failed to store the dictionary setting.');
		});

		return { enabled, revision: next };
	}

	// One transaction covers the rule row and the revision bump, so a failure leaves the previous
	// revision and its rows intact instead of advancing a version that has no change behind it.
	async function saveRule(input: SaveDictionaryRuleInput): Promise<DictionaryRuleWrite> {
		const rule = assertSavable(input.rule);
		const normalizedSource = normalizeRuleSource(rule.source);
		const key: DictionaryRuleKey = [rule.sourceLanguage, rule.targetLanguage, normalizedSource];
		const previousKey =
			input.replaces !== undefined && !sameKey(input.replaces, key) ? input.replaces : null;
		const dictionaryId =
			input.dictionaryId === undefined || input.dictionaryId === null
				? null
				: assertIdentifier(input.dictionaryId, 'dictionaryId');

		const stores =
			dictionaryId === null
				? [DICTIONARY_RULE_STORE, DICTIONARY_META_STORE]
				: [DICTIONARY_RULE_STORE, USER_DICTIONARY_STORE, DICTIONARY_META_STORE];
		const tx = db.transaction(stores, 'readwrite');
		const rules = tx.objectStore(DICTIONARY_RULE_STORE);
		const meta = tx.objectStore(DICTIONARY_META_STORE);

		// Every read is queued before the first write: a rejected write aborts the transaction, and a
		// read issued behind it would report the abort instead of the reason.
		const [occupant, previous, metaRecord, dictionary] = await Promise.all([
			requestToPromise<DictionaryRuleRecord | undefined>(rules.get(key)),
			previousKey === null
				? Promise.resolve<DictionaryRuleRecord | undefined>(undefined)
				: requestToPromise<DictionaryRuleRecord | undefined>(rules.get(previousKey)),
			requestToPromise<DictionaryMetaRecord | undefined>(meta.get(DICTIONARY_META_SCOPE)),
			dictionaryId === null
				? Promise.resolve<unknown>(undefined)
				: requestToPromise<unknown>(tx.objectStore(USER_DICTIONARY_STORE).get(dictionaryId)),
		]);

		if (dictionaryId !== null) {
			if (!isUserDictionaryRecord(dictionary)) {
				throw createStorageError('invalid-argument', 'That dictionary no longer exists.');
			}

			if (
				dictionary.sourceLanguage !== rule.sourceLanguage ||
				dictionary.targetLanguage !== rule.targetLanguage
			) {
				throw createStorageError(
					'invalid-argument',
					'That dictionary belongs to another language pair.',
				);
			}
		}

		if (occupant !== undefined && occupant.id !== rule.id) {
			throw duplicateRule(rule, occupant);
		}

		if (previous !== undefined && previous.id !== rule.id) {
			throw duplicateRule(rule, previous);
		}

		const createdAt = occupant?.createdAt ?? previous?.createdAt ?? rule.createdAt;
		const updatedAt = Date.now();
		const revision = (metaRecord?.revision ?? 0) + 1;
		const stored: DictionaryRuleRecord = {
			...recordFromRule(rule, dictionaryId),
			normalizedSource,
			createdAt,
			updatedAt,
		};

		if (previous !== undefined && previousKey !== null) {
			rules.delete(previousKey);
		}

		rules.put(stored);
		meta.put({ scope: DICTIONARY_META_SCOPE, revision, updatedAt } satisfies DictionaryMetaRecord);

		await transactionDone(tx).catch((error) => {
			if (isConstraintError(error)) {
				throw createStorageError(
					'rule-exists',
					`Rule "${rule.id}" is already stored under another term of pair "${rule.sourceLanguage} → ${rule.targetLanguage}".`,
					{ id: rule.id },
				);
			}

			rethrowWithQuotaCode(error, 'Failed to save the dictionary rule.');
		});

		return {
			rule: {
				...rule,
				normalizedSource,
				dictionaryId,
				suppressed: stored.suppressed,
				createdAt,
				updatedAt,
			},
			revision,
		};
	}

	// Removing the user row is all that "restoring" a built-in needs: the built-in was never
	// overwritten, so the next snapshot simply has nothing overriding it any more.
	async function deleteRule(
		input: DeleteDictionaryRuleInput,
	): Promise<{ deleted: boolean; revision: number }> {
		const sourceLanguage = assertLanguageTag(input.sourceLanguage, 'sourceLanguage');
		const targetLanguage = assertLanguageTag(input.targetLanguage, 'targetLanguage');
		const key: DictionaryRuleKey = [
			sourceLanguage,
			targetLanguage,
			assertTerm(input.normalizedSource, 'normalizedSource'),
		];

		const tx = db.transaction([DICTIONARY_RULE_STORE, DICTIONARY_META_STORE], 'readwrite');
		const rules = tx.objectStore(DICTIONARY_RULE_STORE);
		const meta = tx.objectStore(DICTIONARY_META_STORE);

		const [existing, metaRecord] = await Promise.all([
			requestToPromise<DictionaryRuleRecord | undefined>(rules.get(key)),
			requestToPromise<DictionaryMetaRecord | undefined>(meta.get(DICTIONARY_META_SCOPE)),
		]);

		if (existing === undefined) {
			return { deleted: false, revision: metaRecord?.revision ?? 0 };
		}

		const updatedAt = Date.now();
		const revision = (metaRecord?.revision ?? 0) + 1;

		rules.delete(key);
		meta.put({ scope: DICTIONARY_META_SCOPE, revision, updatedAt } satisfies DictionaryMetaRecord);

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, 'Failed to delete the dictionary rule.');
		});

		return { deleted: true, revision };
	}

	// A storage failure is recorded without touching the revision: the rules that survived are still
	// the ones the translation path uses, and the interface needs to know the write did not land.
	async function recordError(message: string): Promise<void> {
		const tx = db.transaction(DICTIONARY_META_STORE, 'readwrite');
		const meta = tx.objectStore(DICTIONARY_META_STORE);

		const current = await requestToPromise<DictionaryMetaRecord | undefined>(
			meta.get(DICTIONARY_META_SCOPE),
		);

		meta.put({
			scope: DICTIONARY_META_SCOPE,
			revision: current?.revision ?? 0,
			updatedAt: Date.now(),
			lastError: message,
		} satisfies DictionaryMetaRecord);

		await transactionDone(tx).catch(() => {
			// Reporting a storage failure cannot itself be allowed to fail the caller.
		});
	}

	return {
		listRules,
		getRule,
		getRuleById,
		readMeta,
		listSetStates,
		listUserDictionaries,
		createUserDictionary,
		deleteUserDictionary,
		setUserDictionaryEnabled,
		setSetEnabled,
		saveRule,
		deleteRule,
		recordError,
	};
}

function isSetRecord(value: unknown): value is DictionarySetRecord {
	if (!isRecord(value)) {
		return false;
	}

	const setId = textOf(value.setId);
	const updatedAt = timeOf(value.updatedAt);

	return setId !== null && updatedAt !== null && typeof value.enabled === 'boolean';
}

function isUserDictionaryRecord(value: unknown): value is UserDictionaryRecord {
	return (
		isRecord(value) &&
		textOf(value.id) !== null &&
		textOf(value.name) !== null &&
		textOf(value.sourceLanguage) !== null &&
		textOf(value.targetLanguage) !== null &&
		typeof value.enabled === 'boolean' &&
		timeOf(value.createdAt) !== null &&
		timeOf(value.updatedAt) !== null
	);
}

function describeRow(value: unknown): string {
	if (!isRecord(value)) {
		return 'A stored rule is not an object.';
	}

	const id = typeof value.id === 'string' ? value.id : 'unknown';
	const pair =
		typeof value.sourceLanguage === 'string' && typeof value.targetLanguage === 'string'
			? `"${value.sourceLanguage} → ${value.targetLanguage}"`
			: 'an unknown pair';

	return `Rule "${id}" of ${pair} is stored in a form this version cannot use.`;
}
