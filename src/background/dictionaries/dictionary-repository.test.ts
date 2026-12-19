import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { OverlayRule } from '@/overlay/types';
import type { DictionaryRuleRecord } from './dictionary-database';

import { createTestRule } from '@/overlay/testing';
import {
	DICTIONARY_DB_VERSION,
	DICTIONARY_META_SCOPE,
	DICTIONARY_META_STORE,
	DICTIONARY_RULE_STORE,
	dictionaryRuleKeyOf,
	upgradeDictionaryDatabase,
} from './dictionary-database';
import { createDictionaryRepository } from './dictionary-repository';
import {
	openDatabase,
	requestToPromise,
	transactionDone,
} from '@/background/storage/model-database';
import {
	createLegacyDictionaryDatabase,
	createPreKeepDictionaryDatabase,
	createTestDictionaryDatabase,
} from './testing';
import { expectStorageError, withQuotaAbort } from '@/background/storage/testing';

const PAIR = { sourceLanguage: 'en', targetLanguage: 'ru' };

describe('dictionary repository', () => {
	let db: IDBDatabase;
	let repository: ReturnType<typeof createDictionaryRepository>;

	beforeEach(async () => {
		db = await createTestDictionaryDatabase();
		repository = createDictionaryRepository(db);
	});

	afterEach(() => {
		db.close();
	});

	async function storedRows(): Promise<DictionaryRuleRecord[]> {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readonly');

		return requestToPromise<DictionaryRuleRecord[]>(tx.objectStore(DICTIONARY_RULE_STORE).getAll());
	}

	it('starts with no rules and no revision', async () => {
		const read = await repository.listRules();

		expect(read).toEqual({ rules: [], rejected: [] });
		expect(await repository.readMeta()).toBeNull();
	});

	it('stores a rule and opens the first revision', async () => {
		const { rule, revision } = await repository.saveRule({
			rule: createTestRule('u1', 'Skip', 'Пропустить'),
		});

		expect(revision).toBe(1);
		expect(rule.source).toBe('Skip');
		expect(await repository.readMeta()).toMatchObject({
			scope: DICTIONARY_META_SCOPE,
			revision: 1,
		});
	});

	it('advances one revision per change', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });
		const second = await repository.saveRule({ rule: createTestRule('u2', 'Retry', 'Повторить') });

		expect(second.revision).toBe(2);
		expect((await repository.readMeta())?.revision).toBe(2);
	});

	it('derives the stored key from the term instead of trusting the caller', async () => {
		const stale = { ...createTestRule('u1', 'Skip', 'Пропустить'), normalizedSource: 'STALE' };
		const { rule } = await repository.saveRule({ rule: stale });

		expect(rule.normalizedSource).toBe('Skip');
		expect((await storedRows())[0]?.normalizedSource).toBe('Skip');
		expect(await repository.getRule(PAIR, 'STALE')).toBeNull();
	});

	it('lists only the rules of the requested pair', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });
		await repository.saveRule({
			rule: createTestRule('u2', 'Close', 'Закрыть', {
				sourceLanguage: 'de',
				targetLanguage: 'ru',
			}),
		});

		const enRu = await repository.listRules(PAIR);
		const all = await repository.listRules();

		expect(enRu.rules.map((rule) => rule.id)).toEqual(['u1']);
		expect(all.rules.map((rule) => rule.id).sort()).toEqual(['u1', 'u2']);
	});

	it('reads one rule by its directional key', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });

		expect((await repository.getRule(PAIR, 'Skip'))?.id).toBe('u1');
		expect(
			await repository.getRule({ sourceLanguage: 'ru', targetLanguage: 'en' }, 'Skip'),
		).toBeNull();
	});

	it('refuses to overwrite another rule of the same term', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });

		await expectStorageError(
			repository.saveRule({ rule: createTestRule('u2', '  Skip ', 'Повторить') }),
			'rule-exists',
		);

		expect((await storedRows()).map((row) => row.id)).toEqual(['u1']);
	});

	it('refuses one rule id stored under two terms', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });

		// Editing the term passes the previous key; without it the old row would be orphaned under
		// the same id, which the unique index turns into a storage error.
		await expectStorageError(
			repository.saveRule({ rule: createTestRule('u1', 'Retry', 'Повторить') }),
			'rule-exists',
		);

		expect((await storedRows()).map((row) => row.id)).toEqual(['u1']);
	});

	it('moves the row when an edit changes the term and keeps its creation time', async () => {
		const created = Date.now() - 5000;
		const previous = createTestRule('u1', 'Skip', 'Пропустить', { createdAt: created });

		await repository.saveRule({ rule: previous });

		const edited = await repository.saveRule({
			rule: createTestRule('u1', 'Skip this', 'Пропустить шаг', { createdAt: 0 }),
			replaces: dictionaryRuleKeyOf(previous),
		});

		expect((await storedRows()).map((row) => row.normalizedSource)).toEqual(['Skip this']);
		expect(edited.rule.createdAt).toBe(created);
		expect(edited.rule.updatedAt).toBeGreaterThanOrEqual(created);
		expect(edited.revision).toBe(2);
		expect(await repository.getRule(PAIR, 'Skip')).toBeNull();
	});

	it('treats an edit whose previous row is gone as a plain write', async () => {
		const previous = createTestRule('u1', 'Skip', 'Пропустить');

		await repository.saveRule({
			rule: createTestRule('u1', 'Retry', 'Повторить'),
			replaces: dictionaryRuleKeyOf(previous),
		});

		expect((await storedRows()).map((row) => row.normalizedSource)).toEqual(['Retry']);
	});

	it('deletes a rule and leaves nothing behind', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });

		const removed = await repository.deleteRule({
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			normalizedSource: 'Skip',
		});

		expect(removed).toEqual({ deleted: true, revision: 2 });
		expect(await storedRows()).toEqual([]);
		expect((await repository.readMeta())?.revision).toBe(2);
	});

	it('leaves the revision alone when there was nothing to delete', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });

		const removed = await repository.deleteRule({
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			normalizedSource: 'absent',
		});

		expect(removed).toEqual({ deleted: false, revision: 1 });
	});

	it('refuses to store a built-in rule', async () => {
		await expectStorageError(
			repository.saveRule({
				rule: createTestRule('b1', 'Skip', 'Пропустить', { origin: 'builtin' }),
			}),
			'invalid-argument',
		);
	});

	it.each([
		['an empty term', createTestRule('u1', '   ', 'Пропустить')],
		['an empty target', createTestRule('u1', 'Skip', '   ')],
		[
			'a language tag with a space',
			createTestRule('u1', 'Skip', 'Пропустить', { sourceLanguage: 'en US' }),
		],
		['a negative priority', createTestRule('u1', 'Skip', 'Пропустить', { priority: -1 })],
		[
			'an unknown boundary',
			{
				...createTestRule('u1', 'Skip', 'Пропустить'),
				boundary: 'fuzzy',
			} as unknown as OverlayRule,
		],
		[
			'an unknown case mode',
			{
				...createTestRule('u1', 'Skip', 'Пропустить'),
				targetCase: 'shout',
			} as unknown as OverlayRule,
		],
		['a missing identifier', createTestRule('', 'Skip', 'Пропустить')],
	])('rejects %s', async (_label, rule) => {
		await expectStorageError(repository.saveRule({ rule }), 'invalid-argument');
	});

	it('reports a row whose key no longer matches its term', async () => {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readwrite');

		tx.objectStore(DICTIONARY_RULE_STORE).add({
			...createTestRule('u1', 'Skip', 'Пропустить'),
			normalizedSource: 'other',
		});

		await transactionDone(tx);

		const read = await repository.listRules();

		expect(read.rules).toEqual([]);
		expect(read.rejected).toEqual([
			'Rule "u1" of "en → ru" is stored in a form this version cannot use.',
		]);
	});

	it('drops a row written by a newer schema instead of guessing its meaning', async () => {
		const tx = db.transaction(DICTIONARY_RULE_STORE, 'readwrite');

		tx.objectStore(DICTIONARY_RULE_STORE).add({
			...createTestRule('u1', 'Skip', 'Пропустить'),
			schemaVersion: 99,
		});

		await transactionDone(tx);

		expect((await repository.listRules()).rules).toEqual([]);
	});

	it('records a storage failure without advancing the revision', async () => {
		await repository.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') });

		await repository.recordError('The rule store could not be read.');

		expect(await repository.readMeta()).toMatchObject({
			revision: 1,
			lastError: 'The rule store could not be read.',
		});

		const saved = await repository.saveRule({ rule: createTestRule('u2', 'Retry', 'Повторить') });

		expect(saved.revision).toBe(2);
		expect((await repository.readMeta())?.lastError).toBeUndefined();
	});

	it('rolls the rule write back when the revision write fails', async () => {
		const failing = createDictionaryRepository(withQuotaAbort(db, DICTIONARY_META_STORE));

		await expectStorageError(
			failing.saveRule({ rule: createTestRule('u1', 'Skip', 'Пропустить') }),
			'quota-exceeded',
		);

		expect(await storedRows()).toEqual([]);
		expect(await repository.readMeta()).toBeNull();
	});

	it('records a switched-off dictionary as a change of the shared revision', async () => {
		const written = await repository.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		expect(written).toEqual({ enabled: false, revision: 1 });
		expect(await repository.listSetStates()).toEqual([
			{ setId: 'test.ui-phrases', enabled: false, updatedAt: expect.any(Number) },
		]);
	});

	it('bumps no revision for a dictionary already at the requested position', async () => {
		await repository.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		const repeat = await repository.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		expect(repeat).toEqual({ enabled: false, revision: 1 });
		expect(await repository.listSetStates()).toHaveLength(1);
	});

	it('drops the stored row once a dictionary is switched back on', async () => {
		await repository.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });
		await repository.setSetEnabled({ setId: 'test.other', enabled: false });

		const restored = await repository.setSetEnabled({ setId: 'test.ui-phrases', enabled: true });

		expect(restored).toEqual({ enabled: true, revision: 3 });
		expect(await repository.listSetStates()).toEqual([
			{ setId: 'test.other', enabled: false, updatedAt: expect.any(Number) },
		]);

		// The row is gone rather than rewritten as "on", so switching the same dictionary off again is
		// a change from the shipped default once more.
		expect(await repository.setSetEnabled({ setId: 'test.ui-phrases', enabled: false })).toEqual({
			enabled: false,
			revision: 4,
		});
	});

	it('refuses a switch that names no dictionary', async () => {
		await expectStorageError(
			repository.setSetEnabled({ setId: '   ', enabled: false }),
			'invalid-argument',
		);
	});

	it('stores global dictionaries and their words with revision changes', async () => {
		const dictionary = await repository.createKeepDictionary({ id: 'keep-1', name: 'Names' });
		const word = await repository.addKeepWord({
			id: 'word-1',
			dictionaryId: dictionary.id,
			word: 'Glyphlet',
		});

		expect(await repository.listKeepDictionaries()).toMatchObject([
			{ id: 'keep-1', name: 'Names', enabled: true },
		]);
		expect(await repository.listKeepWords(dictionary.id)).toMatchObject([
			{ id: 'word-1', word: 'Glyphlet', normalizedWord: 'glyphlet' },
		]);
		expect(await repository.readMeta()).toMatchObject({ revision: 2 });
		await repository.updateKeepWord(dictionary.id, word.id, 'Glyphlet App');
		expect(await repository.listKeepWords(dictionary.id)).toMatchObject([
			{ id: 'word-1', word: 'Glyphlet App', normalizedWord: 'glyphlet app' },
		]);

		await repository.setKeepDictionaryEnabled(dictionary.id, false);
		await repository.deleteKeepWord(dictionary.id, word.id);
		expect(await repository.deleteKeepDictionary(dictionary.id)).toBe(true);
		expect(await repository.listKeepDictionaries()).toEqual([]);
		expect(await repository.readMeta()).toMatchObject({ revision: 6 });
	});

	it('rejects duplicate edited words without advancing the revision', async () => {
		const dictionary = await repository.createKeepDictionary({ id: 'keep-1', name: 'Names' });
		await repository.addKeepWord({ id: 'word-1', dictionaryId: dictionary.id, word: 'Glyphlet' });
		await repository.addKeepWord({ id: 'word-2', dictionaryId: dictionary.id, word: 'Browser' });

		await expectStorageError(
			repository.updateKeepWord(dictionary.id, 'word-2', ' glyphlet '),
			'rule-exists',
		);
		expect(await repository.readMeta()).toMatchObject({ revision: 3 });
	});

	it('rejects duplicate global words without advancing the revision', async () => {
		const dictionary = await repository.createKeepDictionary({ id: 'keep-1', name: 'Names' });
		await repository.addKeepWord({ id: 'word-1', dictionaryId: dictionary.id, word: 'Glyphlet' });

		await expectStorageError(
			repository.addKeepWord({ id: 'word-2', dictionaryId: dictionary.id, word: ' glyphlet ' }),
			'rule-exists',
		);
		expect(await repository.readMeta()).toMatchObject({ revision: 2 });
	});
});

describe('dictionary repository on a migrated database', () => {
	it('adds global dictionary stores without changing pair-specific user rules', async () => {
		const previous = await createPreKeepDictionaryDatabase();
		const name = previous.name;
		const previousRepository = createDictionaryRepository(previous);
		await previousRepository.saveRule({
			rule: createTestRule('user-rule', 'Glyphlet', 'Глифлет', {
				sourceLanguage: 'en',
				targetLanguage: 'ru',
			}),
		});
		previous.close();

		const migrated = await openDatabase(name, DICTIONARY_DB_VERSION, upgradeDictionaryDatabase);
		const repository = createDictionaryRepository(migrated);

		expect((await repository.listRules()).rules.map((rule) => rule.source)).toEqual(['Glyphlet']);
		expect(await repository.listKeepDictionaries()).toEqual([]);
		const dictionary = await repository.createKeepDictionary({ id: 'keep-1', name: 'Global' });
		expect(dictionary.enabled).toBe(true);

		migrated.close();
	});

	it('switches a dictionary on a database that gained the set store by migration', async () => {
		const legacy = await createLegacyDictionaryDatabase();
		const name = legacy.name;

		legacy.close();

		const migrated = await openDatabase(name, DICTIONARY_DB_VERSION, upgradeDictionaryDatabase);
		const repository = createDictionaryRepository(migrated);

		expect(await repository.listSetStates()).toEqual([]);
		expect(await repository.setSetEnabled({ setId: 'test.ui-phrases', enabled: false })).toEqual({
			enabled: false,
			revision: 1,
		});
		expect(await repository.readMeta()).toMatchObject({ revision: 1 });

		migrated.close();
	});
});
