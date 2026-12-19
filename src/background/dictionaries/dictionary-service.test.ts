import { describe, expect, it, vi } from 'vitest';

import { NO_SPAN_MAPPER } from '@/overlay/mapping';
import { SENTENCE_SPANS_MAPPER } from '@/overlay/mappers/sentence-spans';
import { EMPTY_SNAPSHOT } from '@/overlay/snapshot';
import { createTestRule } from '@/overlay/testing';
import { DICTIONARY_META_SCOPE, DICTIONARY_RULE_STORE } from './dictionary-database';
import { createDictionaryService } from './dictionary-service';
import {
	createTestBuiltinEntry,
	createTestBuiltinManifest,
	createTestDictionaryDatabase,
} from './testing';
import type { DictionaryRepository } from './dictionary-repository';
import type { DictionaryMetaRecord } from './dictionary-database';

function builtinValues(): unknown[] {
	return [
		createTestBuiltinManifest([
			createTestBuiltinEntry('Skip', 'Пропустить'),
			createTestBuiltinEntry('Close', 'Закрыть'),
		]),
		createTestBuiltinManifest([createTestBuiltinEntry('Start', 'Начать')], {
			id: 'test.de-ru',
			sourceLanguage: 'de',
			targetLanguage: 'ru',
		}),
	];
}

function stubRepository(overrides: Partial<DictionaryRepository> = {}): DictionaryRepository {
	return {
		listRules: async () => ({ rules: [], rejected: [] }),
		getRule: async () => null,
		getRuleById: async () => null,
		readMeta: async () => null,
		listSetStates: async () => [],
		listUserDictionaries: async () => [],
		createUserDictionary: async () => {
			throw new Error('The service never writes through this repository.');
		},
		deleteUserDictionary: async () => false,
		setUserDictionaryEnabled: async () => {
			throw new Error('The service never writes through this repository.');
		},
		setSetEnabled: async () => {
			throw new Error('The service never writes through this repository.');
		},
		saveRule: async () => {
			throw new Error('The service never writes through this repository.');
		},
		deleteRule: async () => {
			throw new Error('The service never writes through this repository.');
		},
		recordError: async () => {},
		...overrides,
	};
}

describe('dictionary service', () => {
	it('serves the overlay without a database it never had to open', async () => {
		const open = vi.fn(async () => {
			throw new Error('Opening must not happen for a repository that is already there.');
		});
		const service = createDictionaryService({
			repository: stubRepository(),
			builtinValues: builtinValues(),
			openDatabase: open,
		});

		const snapshot = await service.manager.snapshot();

		expect(open).not.toHaveBeenCalled();
		expect(await service.overlay.snapshot()).toBe(snapshot);
		expect(snapshot.rules.map((rule) => rule.source).sort()).toEqual(['Close', 'Skip', 'Start']);

		service.close();
	});

	it('counts the enabled rules of every pair the snapshot actually carries', async () => {
		const meta: DictionaryMetaRecord = {
			scope: DICTIONARY_META_SCOPE,
			revision: 7,
			updatedAt: 1_700_000_000_000,
		};
		const service = createDictionaryService({
			repository: stubRepository({
				listRules: async () => ({
					rules: [
						{
							...createTestRule('u-retry', 'Retry', 'Повторить'),
							dictionaryId: null,
							suppressed: false,
						},
						{
							...createTestRule('u-off', 'Dark mode', 'Тёмная тема', { enabled: false }),
							dictionaryId: null,
							suppressed: false,
						},
						{
							...createTestRule('u-de', 'Start', 'Anfangen', {
								sourceLanguage: 'de',
								targetLanguage: 'ru',
							}),
							dictionaryId: null,
							suppressed: false,
						},
					],
					rejected: [],
				}),
				readMeta: async () => meta,
			}),
			builtinValues: builtinValues(),
		});

		const snapshot = await service.manager.snapshot();
		const state = await service.state();

		// Five rows survive composition: the built-in "Start" of de → ru is replaced, not added to.
		// "Dark mode" is switched off, so it neither counts as active nor opens a pair of its own.
		expect(snapshot.rules).toHaveLength(5);
		expect(state).toEqual({
			fingerprint: snapshot.fingerprint,
			builtinDigest: snapshot.builtinDigest,
			revision: 7,
			ruleCount: 4,
			pairCount: 2,
			mapperId: 'sentence-spans',
			canMapPartial: false,
		});
	});

	it('leaves out the rules of a switched-off user dictionary', async () => {
		const service = createDictionaryService({
			repository: stubRepository({
				listRules: async () => ({
					rules: [
						{
							...createTestRule('u-1', 'Glyphlet', 'Глифлет'),
							dictionaryId: 'dict-on',
							suppressed: false,
						},
						{
							...createTestRule('u-2', 'Browser', 'Браузер'),
							dictionaryId: 'dict-off',
							suppressed: false,
						},
					],
					rejected: [],
				}),
				listUserDictionaries: async () => [
					{
						id: 'dict-on',
						name: 'On',
						sourceLanguage: 'en',
						targetLanguage: 'ru',
						enabled: true,
						createdAt: 1,
						updatedAt: 1,
					},
					{
						id: 'dict-off',
						name: 'Off',
						sourceLanguage: 'en',
						targetLanguage: 'ru',
						enabled: false,
						createdAt: 1,
						updatedAt: 1,
					},
				],
			}),
			builtinValues: builtinValues(),
		});

		const state = await service.state();
		const snapshot = await service.manager.snapshot();
		const sources = snapshot.rules.map((rule) => rule.source);

		expect(sources).toContain('Glyphlet');
		expect(sources).not.toContain('Browser');
		expect(state.ruleCount).toBe(4);

		service.close();
	});

	it('names the mapper the translation path will use', async () => {
		const service = createDictionaryService({
			repository: stubRepository(),
			builtinValues: builtinValues(),
			mapper: NO_SPAN_MAPPER,
		});

		const state = await service.state();

		expect(state).toMatchObject({ mapperId: 'none', canMapPartial: false });
		expect(service.overlay.mapper).toBe(NO_SPAN_MAPPER);

		service.close();
	});

	it('reports an empty state instead of failing when the store cannot be read', async () => {
		const service = createDictionaryService({
			repository: stubRepository({
				listRules: async () => {
					throw new Error('The dictionary store is unavailable.');
				},
			}),
			builtinValues: builtinValues(),
		});

		expect(await service.state()).toEqual({
			fingerprint: EMPTY_SNAPSHOT.fingerprint,
			builtinDigest: EMPTY_SNAPSHOT.builtinDigest,
			revision: 0,
			ruleCount: 0,
			pairCount: 0,
			mapperId: 'sentence-spans',
			canMapPartial: false,
		});

		service.close();
	});

	it('hands the translation path a snapshot that never rejects, whatever the store does', async () => {
		const service = createDictionaryService({
			repository: stubRepository({
				recordError: async () => {
					throw new Error('Even the diagnostic write failed.');
				},
				listRules: async () => {
					throw new Error('The dictionary store is unavailable.');
				},
			}),
			builtinValues: builtinValues(),
		});

		await expect(service.overlay.snapshot()).resolves.toBe(EMPTY_SNAPSHOT);

		service.close();
	});

	it('does not open the store until the overlay is asked for rules', async () => {
		const db = await createTestDictionaryDatabase();
		const open = vi.fn(async () => db);
		const service = createDictionaryService({
			openDatabase: open,
			builtinValues: builtinValues(),
		});

		expect(open).not.toHaveBeenCalled();

		await service.overlay.snapshot();
		await service.state();

		expect(open).toHaveBeenCalledTimes(1);

		service.close();
	});

	it('lets a connection that failed to open be retried by the next request', async () => {
		const db = await createTestDictionaryDatabase();
		let attempts = 0;
		const service = createDictionaryService({
			builtinValues: builtinValues(),
			openDatabase: async () => {
				attempts += 1;

				if (attempts === 1) {
					throw new Error('The dictionary store was busy.');
				}

				return db;
			},
		});

		expect((await service.state()).ruleCount).toBe(0);
		expect(await service.overlay.snapshot()).not.toBe(EMPTY_SNAPSHOT);
		expect((await service.state()).ruleCount).toBe(3);
		expect(attempts).toBeGreaterThan(1);

		service.close();
	});

	it('releases the connection it opened so a new generation gets its own', async () => {
		const databases = [await createTestDictionaryDatabase(), await createTestDictionaryDatabase()];
		let opened = 0;
		const openDatabase = async () => databases[opened++]!;

		const first = createDictionaryService({ builtinValues: builtinValues(), openDatabase });

		await first.state();
		expect(() => databases[0]!.transaction(DICTIONARY_RULE_STORE, 'readonly')).not.toThrow();

		first.close();

		expect(() => databases[0]!.transaction(DICTIONARY_RULE_STORE, 'readonly')).toThrow();

		const second = createDictionaryService({ builtinValues: builtinValues(), openDatabase });

		await second.state();

		expect(opened).toBe(2);
		expect(() => databases[1]!.transaction(DICTIONARY_RULE_STORE, 'readonly')).not.toThrow();

		second.close();
	});

	it('closes a connection that finishes opening after the service closes', async () => {
		const db = await createTestDictionaryDatabase();
		const opened = Promise.withResolvers<IDBDatabase>();
		const close = vi.spyOn(db, 'close');
		const service = createDictionaryService({
			builtinValues: builtinValues(),
			openDatabase: () => opened.promise,
		});
		const pending = service.state();

		service.close();
		opened.resolve(db);

		try {
			await pending;

			expect(close).toHaveBeenCalledOnce();
			expect(() => db.transaction(DICTIONARY_RULE_STORE, 'readonly')).toThrow();
		} finally {
			db.close();
		}
	});

	it('does not reopen a closed service when its pending connection fails', async () => {
		const opened = Promise.withResolvers<IDBDatabase>();
		const open = vi.fn(() => opened.promise);
		const service = createDictionaryService({
			builtinValues: builtinValues(),
			openDatabase: open,
		});
		const pending = service.state();

		service.close();
		opened.reject(new Error('The dictionary store did not open.'));

		expect((await pending).ruleCount).toBe(0);
		expect((await service.state()).ruleCount).toBe(0);
		expect(open).toHaveBeenCalledOnce();
	});

	it('does not open a connection when first used after closing', async () => {
		const open = vi.fn(async () => {
			throw new Error('The dictionary store is unavailable.');
		});
		const service = createDictionaryService({ openDatabase: open });

		service.close();

		expect(await service.overlay.snapshot()).toBe(EMPTY_SNAPSHOT);
		expect(open).not.toHaveBeenCalled();
	});

	it('defaults to the sentence-span mapper', async () => {
		const service = createDictionaryService({ repository: stubRepository() });

		expect(service.overlay.mapper).toBe(SENTENCE_SPANS_MAPPER);

		service.close();
	});
});
