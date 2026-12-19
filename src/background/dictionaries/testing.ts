import { openDatabase } from '@/background/storage/model-database';

import {
	DICTIONARY_DB_NAME,
	DICTIONARY_DB_VERSION,
	DICTIONARY_META_STORE,
	DICTIONARY_RULE_STORE,
	DICTIONARY_SET_STORE,
	upgradeDictionaryDatabase,
} from './dictionary-database';

let nextDatabaseId = 0;

export function createTestDictionaryDatabase(): Promise<IDBDatabase> {
	nextDatabaseId += 1;

	return openDatabase(
		`${DICTIONARY_DB_NAME}-test-${nextDatabaseId}`,
		DICTIONARY_DB_VERSION,
		upgradeDictionaryDatabase,
	);
}

// The schema as it shipped before a built-in dictionary could be switched: the stores a real install
// already holds at its own version, so a migration is tested against what a browser carries in.
const LEGACY_DICTIONARY_DB_VERSION = 1;

function upgradeBeforeSetSwitch(database: IDBDatabase, oldVersion: number): void {
	if (oldVersion < 1) {
		const rules = database.createObjectStore(DICTIONARY_RULE_STORE, {
			keyPath: ['sourceLanguage', 'targetLanguage', 'normalizedSource'],
		});

		rules.createIndex('id', 'id', { unique: true });

		database.createObjectStore(DICTIONARY_META_STORE, { keyPath: 'scope' });
	}
}

export function createLegacyDictionaryDatabase(): Promise<IDBDatabase> {
	nextDatabaseId += 1;

	return openDatabase(
		`${DICTIONARY_DB_NAME}-test-${nextDatabaseId}`,
		LEGACY_DICTIONARY_DB_VERSION,
		upgradeBeforeSetSwitch,
	);
}

export function createPreKeepDictionaryDatabase(): Promise<IDBDatabase> {
	nextDatabaseId += 1;

	return openDatabase(`${DICTIONARY_DB_NAME}-test-${nextDatabaseId}`, 2, (database, oldVersion) => {
		upgradeBeforeSetSwitch(database, oldVersion);

		if (!database.objectStoreNames.contains(DICTIONARY_SET_STORE)) {
			database.createObjectStore(DICTIONARY_SET_STORE, { keyPath: 'setId' });
		}
	});
}

// The schema as it shipped with global keep dictionaries: pair-independent word lists that version 4
// replaces with pair-bound user dictionaries.
export function createKeepDictionaryDatabase(): Promise<IDBDatabase> {
	nextDatabaseId += 1;

	return openDatabase(`${DICTIONARY_DB_NAME}-test-${nextDatabaseId}`, 3, (database, oldVersion) => {
		upgradeBeforeSetSwitch(database, oldVersion);

		if (!database.objectStoreNames.contains(DICTIONARY_SET_STORE)) {
			database.createObjectStore(DICTIONARY_SET_STORE, { keyPath: 'setId' });
		}

		if (!database.objectStoreNames.contains('keepDictionaries')) {
			database.createObjectStore('keepDictionaries', { keyPath: 'id' });
		}

		if (!database.objectStoreNames.contains('keepWords')) {
			database.createObjectStore('keepWords', { keyPath: ['dictionaryId', 'normalizedWord'] });
		}
	});
}

export function createTestBuiltinManifest(
	entries: readonly unknown[],
	options: {
		id?: string;
		name?: string;
		sourceLanguage?: string;
		targetLanguage?: string;
		version?: string;
	} = {},
): Record<string, unknown> {
	return {
		schemaVersion: 1,
		id: options.id ?? 'test.ui-phrases',
		version: options.version ?? '1',
		name: options.name ?? 'Test set',
		sourceLanguage: options.sourceLanguage ?? 'en',
		targetLanguage: options.targetLanguage ?? 'ru',
		provenance: 'glyphlet-authored',
		license: 'CC0-1.0',
		entries,
	};
}

export function createTestBuiltinEntry(source: string, target: string): Record<string, unknown> {
	return { source, target };
}
