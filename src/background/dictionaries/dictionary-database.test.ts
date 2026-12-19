import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
	DICTIONARY_DB_NAME,
	DICTIONARY_DB_STORES,
	DICTIONARY_DB_VERSION,
	DICTIONARY_META_SCOPE,
	DICTIONARY_META_STORE,
	DICTIONARY_RULE_STORE,
	DICTIONARY_SET_STORE,
	USER_DICTIONARY_STORE,
	dictionaryRuleKeyOf,
	upgradeDictionaryDatabase,
	type DictionaryRuleRecord,
} from './dictionary-database';
import { ruleFromRecord } from './dictionary-repository';
import {
	openDatabase,
	requestToPromise,
	transactionDone,
} from '@/background/storage/model-database';
import {
	createKeepDictionaryDatabase,
	createLegacyDictionaryDatabase,
	createTestDictionaryDatabase,
} from './testing';

function ruleRecord(overrides: Partial<DictionaryRuleRecord> = {}): DictionaryRuleRecord {
	return {
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		normalizedSource: 'skip',
		id: 'rule-1',
		schemaVersion: 1,
		source: 'Skip',
		target: 'Пропустить',
		caseSensitive: false,
		boundary: 'whole_term',
		targetCase: 'fixed',
		enabled: true,
		suppressed: false,
		priority: 0,
		dictionaryId: null,
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	};
}

describe('dictionary database schema', () => {
	let db: IDBDatabase;

	beforeEach(async () => {
		db = await createTestDictionaryDatabase();
	});

	afterEach(() => {
		db.close();
	});

	it('creates the rule and meta stores', () => {
		for (const store of DICTIONARY_DB_STORES) {
			expect(db.objectStoreNames.contains(store)).toBe(true);
		}
	});

	it('indexes rule ids uniquely so one rule cannot occupy two terms', async () => {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readwrite');
		const store = tx.objectStore(DICTIONARY_RULE_STORE);

		store.add(ruleRecord());
		store.add(ruleRecord({ normalizedSource: 'retry', source: 'Retry' }));

		await expect(transactionDone(tx)).rejects.toMatchObject({ name: 'ConstraintError' });
	});

	it('keys a rule by its directional term so an override is one lookup', async () => {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readwrite');

		tx.objectStore(DICTIONARY_RULE_STORE).add(ruleRecord());

		await transactionDone(tx);

		const read = db.transaction(DICTIONARY_RULE_STORE, 'readonly');
		const stored = await requestToPromise<DictionaryRuleRecord | undefined>(
			read.objectStore(DICTIONARY_RULE_STORE).get(dictionaryRuleKeyOf(ruleRecord())),
		);

		expect(stored?.id).toBe('rule-1');
		expect(stored?.target).toBe('Пропустить');
	});

	it('separates the same term across language directions', async () => {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readwrite');
		const store = tx.objectStore(DICTIONARY_RULE_STORE);

		store.add(ruleRecord());
		store.add(ruleRecord({ id: 'rule-2', sourceLanguage: 'ru', targetLanguage: 'en' }));

		await transactionDone(tx);

		const read = db.transaction(DICTIONARY_RULE_STORE, 'readonly');
		const rows = await requestToPromise<DictionaryRuleRecord[]>(
			read.objectStore(DICTIONARY_RULE_STORE).getAll(),
		);

		expect(rows.map((row) => row.id)).toEqual(['rule-1', 'rule-2']);
	});

	it('keeps a single meta row per scope', async () => {
		const tx = db.transaction(DICTIONARY_META_STORE, 'readwrite');
		const store = tx.objectStore(DICTIONARY_META_STORE);

		store.put({ scope: DICTIONARY_META_SCOPE, revision: 1, updatedAt: 1 });
		store.put({ scope: DICTIONARY_META_SCOPE, revision: 2, updatedAt: 2 });

		await transactionDone(tx);

		const read = db.transaction(DICTIONARY_META_STORE, 'readonly');
		const rows = await requestToPromise<DictionaryRuleRecord[]>(
			read.objectStore(DICTIONARY_META_STORE).getAll(),
		);

		expect(rows).toHaveLength(1);
	});
});

describe('dictionary database lifecycle', () => {
	it('reopens the same database with its rows intact', async () => {
		const first = await createTestDictionaryDatabase();
		const tx = first.transaction(DICTIONARY_RULE_STORE, 'readwrite');

		tx.objectStore(DICTIONARY_RULE_STORE).add(ruleRecord());
		await transactionDone(tx);

		const name = first.name;
		const version = first.version;

		first.close();

		const second = await openDatabase(name, version, upgradeDictionaryDatabase);
		const read = second.transaction(DICTIONARY_RULE_STORE, 'readonly');
		const rows = await requestToPromise<DictionaryRuleRecord[]>(
			read.objectStore(DICTIONARY_RULE_STORE).getAll(),
		);

		expect(rows.map((row) => row.id)).toEqual(['rule-1']);

		second.close();
	});

	it('gains the set store on a database opened before the switch existed', async () => {
		const legacy = await createLegacyDictionaryDatabase();

		expect(legacy.version).toBe(1);
		expect(legacy.objectStoreNames.contains(DICTIONARY_SET_STORE)).toBe(false);

		const tx = legacy.transaction(DICTIONARY_RULE_STORE, 'readwrite');

		tx.objectStore(DICTIONARY_RULE_STORE).add(ruleRecord());
		await transactionDone(tx);

		const name = legacy.name;

		legacy.close();

		const migrated = await openDatabase(name, DICTIONARY_DB_VERSION, upgradeDictionaryDatabase);
		const read = migrated.transaction(DICTIONARY_RULE_STORE, 'readonly');
		const rows = await requestToPromise<DictionaryRuleRecord[]>(
			read.objectStore(DICTIONARY_RULE_STORE).getAll(),
		);

		expect(migrated.version).toBe(DICTIONARY_DB_VERSION);
		expect(migrated.objectStoreNames.contains(DICTIONARY_SET_STORE)).toBe(true);
		expect(rows.map((row) => row.id)).toEqual(['rule-1']);

		migrated.close();
	});

	it('replaces keep stores with user dictionaries and keeps flat rules readable', async () => {
		const legacy = await createKeepDictionaryDatabase();
		const keepTx = legacy.transaction(['keepDictionaries', 'keepWords'], 'readwrite');

		keepTx.objectStore('keepDictionaries').add({
			id: 'keep-1',
			name: 'Names',
			enabled: true,
			createdAt: 1,
			updatedAt: 1,
		});
		keepTx.objectStore('keepWords').add({
			dictionaryId: 'keep-1',
			normalizedWord: 'glyphlet',
			id: 'word-1',
			word: 'Glyphlet',
			createdAt: 1,
		});
		await transactionDone(keepTx);

		const legacyRule: Record<string, unknown> = { ...ruleRecord(), normalizedSource: 'Skip' };
		delete legacyRule.dictionaryId;

		const ruleTx = legacy.transaction(DICTIONARY_RULE_STORE, 'readwrite');
		ruleTx.objectStore(DICTIONARY_RULE_STORE).add(legacyRule);
		await transactionDone(ruleTx);

		const name = legacy.name;

		legacy.close();

		const migrated = await openDatabase(name, DICTIONARY_DB_VERSION, upgradeDictionaryDatabase);
		const read = migrated.transaction(DICTIONARY_RULE_STORE, 'readonly');
		const rows = await requestToPromise<unknown[]>(
			read.objectStore(DICTIONARY_RULE_STORE).getAll(),
		);

		expect(migrated.objectStoreNames.contains(USER_DICTIONARY_STORE)).toBe(true);
		expect(migrated.objectStoreNames.contains('keepDictionaries')).toBe(false);
		expect(migrated.objectStoreNames.contains('keepWords')).toBe(false);
		expect(rows).toHaveLength(1);
		expect(ruleFromRecord(rows[0])?.dictionaryId).toBeNull();

		migrated.close();
	});

	it('reopens a database that already has the set store without rebuilding it', async () => {
		// A build of this branch created all three stores while the database was still at version 1, so
		// the bump had to leave a database that has the store alone instead of failing its open.
		const interim = await openDatabase(
			`${DICTIONARY_DB_NAME}-test-interim`,
			1,
			upgradeDictionaryDatabase,
		);
		const interimStores = interim.objectStoreNames.length;

		interim.close();

		expect(interimStores).toBe(DICTIONARY_DB_STORES.length);

		const reopened = await openDatabase(
			interim.name,
			DICTIONARY_DB_VERSION,
			upgradeDictionaryDatabase,
		);

		expect(reopened.version).toBe(DICTIONARY_DB_VERSION);
		expect(reopened.objectStoreNames.length).toBe(DICTIONARY_DB_STORES.length);

		reopened.close();
	});
});
