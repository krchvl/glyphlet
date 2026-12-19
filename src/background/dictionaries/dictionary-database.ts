import { createStorageError, isQuotaExceededError } from '@/background/storage/storage-errors';
import { openDatabase } from '@/background/storage/model-database';
import type { OverlayBoundary, OverlayTargetCase } from '@/overlay/types';

export const DICTIONARY_DB_NAME = 'glyphlet-dictionaries';
export const DICTIONARY_DB_VERSION = 3;

export const DICTIONARY_RULE_STORE = 'dictionaryRules';
export const DICTIONARY_META_STORE = 'dictionaryMeta';
export const DICTIONARY_SET_STORE = 'dictionarySetStates';
export const KEEP_DICTIONARY_STORE = 'keepDictionaries';
export const KEEP_WORD_STORE = 'keepWords';

export const DICTIONARY_DB_STORES = [
	DICTIONARY_RULE_STORE,
	DICTIONARY_META_STORE,
	DICTIONARY_SET_STORE,
	KEEP_DICTIONARY_STORE,
	KEEP_WORD_STORE,
] as const;

// Keeping user rules in their own database means a failed dictionary migration cannot stop the
// model database from opening, so a dictionary error can never cost the user a translation.
export type DictionaryRuleKey = [
	sourceLanguage: string,
	targetLanguage: string,
	normalizedSource: string,
];

export type DictionaryRuleRecord = {
	sourceLanguage: string;
	targetLanguage: string;
	normalizedSource: string;
	id: string;
	schemaVersion: number;
	source: string;
	target: string;
	caseSensitive: boolean;
	boundary: OverlayBoundary;
	targetCase: OverlayTargetCase;
	enabled: boolean;
	priority: number;
	createdAt: number;
	updatedAt: number;
};

export type DictionaryMetaRecord = {
	scope: 'user';
	revision: number;
	updatedAt: number;
	lastError?: string;
};

// A row exists only for a set the user has switched, and its absence means shipped-and-on. Storing
// the choice rather than the phrases is what keeps a built-in update able to add entries the user
// never had to opt into, while a switch they moved survives the update.
export type DictionarySetRecord = {
	setId: string;
	enabled: boolean;
	updatedAt: number;
};

export type KeepDictionaryRecord = {
	id: string;
	name: string;
	enabled: boolean;
	createdAt: number;
	updatedAt: number;
};

export type KeepWordRecord = {
	dictionaryId: string;
	normalizedWord: string;
	id: string;
	word: string;
	createdAt: number;
};

export const DICTIONARY_META_SCOPE = 'user';

// Sequential versioned migrations, in the same shape as the model database: a connection at any
// older version reaches the current one inside a single upgrade transaction.
export function upgradeDictionaryDatabase(database: IDBDatabase, oldVersion: number): void {
	if (oldVersion < 1) {
		const rules = database.createObjectStore(DICTIONARY_RULE_STORE, {
			keyPath: ['sourceLanguage', 'targetLanguage', 'normalizedSource'],
		});

		// One rule row per id: the row is keyed by its term, so moving a term without removing the
		// old row would otherwise leave a second copy overriding a phrase the user already changed.
		rules.createIndex('id', 'id', { unique: true });

		database.createObjectStore(DICTIONARY_META_STORE, { keyPath: 'scope' });
	}

	// The set store arrived after this database had already shipped at version 1, and a browser never
	// re-runs the upgrade block of the version it holds, so the store needs a version of its own and
	// an existence guard: an install from before the switch gains the store it is missing, while a
	// database that already has it is left alone instead of failing the open with a ConstraintError.
	if (!database.objectStoreNames.contains(DICTIONARY_SET_STORE)) {
		database.createObjectStore(DICTIONARY_SET_STORE, { keyPath: 'setId' });
	}

	if (!database.objectStoreNames.contains(KEEP_DICTIONARY_STORE)) {
		database.createObjectStore(KEEP_DICTIONARY_STORE, { keyPath: 'id' });
	}

	if (!database.objectStoreNames.contains(KEEP_WORD_STORE)) {
		database.createObjectStore(KEEP_WORD_STORE, {
			keyPath: ['dictionaryId', 'normalizedWord'],
		});
	}
}

export function openDictionaryDatabase(): Promise<IDBDatabase> {
	return openDatabase(DICTIONARY_DB_NAME, DICTIONARY_DB_VERSION, upgradeDictionaryDatabase);
}

export function dictionaryRuleKeyOf(record: {
	sourceLanguage: string;
	targetLanguage: string;
	normalizedSource: string;
}): DictionaryRuleKey {
	return [record.sourceLanguage, record.targetLanguage, record.normalizedSource];
}

export function dictionaryQuotaError(error: unknown, message: string): Error {
	return isQuotaExceededError(error)
		? createStorageError('quota-exceeded', message)
		: (error as Error);
}
