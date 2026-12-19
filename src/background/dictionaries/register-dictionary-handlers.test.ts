import { describe, expect, it } from 'vitest';

import { createStorageError } from '@/background/storage/storage-errors';
import { createDictionaryRepository } from './dictionary-repository';
import { createDictionaryService } from './dictionary-service';
import { createDictionaryHandlerRegistration } from './register-dictionary-handlers';
import {
	createTestBuiltinEntry,
	createTestBuiltinManifest,
	createTestDictionaryDatabase,
} from './testing';
import type { MessageRouter } from '@/background/message-router';
import type { OverlaySnapshot } from '@/overlay/types';
import type { DictionaryRepository } from './dictionary-repository';
import type { DictionaryService } from './dictionary-service';
import type {
	DictionaryRuleDeleteResult,
	DictionaryRuleListResult,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
	UserDictionaryCreateResult,
	UserDictionaryListResult,
	UserDictionaryWordAddResult,
	UserDictionaryWordUpdateResult,
	RequestType,
} from '@/shared/messaging';

const EN_RU = { sourceLanguage: 'en', targetLanguage: 'ru' };
const DE_RU = { sourceLanguage: 'de', targetLanguage: 'ru' };

// A shipped phrase is addressed by a manifest-derived id, which is what lets a write naming one be
// refused for the reason that is true about it.
const BUILTIN_SKIP_ID = 'test.ui-phrases:0';

function builtinValues(): unknown[] {
	return [
		createTestBuiltinManifest(
			[createTestBuiltinEntry('Skip', 'Пропустить'), createTestBuiltinEntry('Close', 'Закрыть')],
			{ name: 'English interface' },
		),
		createTestBuiltinManifest([createTestBuiltinEntry('Start', 'Начать')], {
			id: 'test.de-ru',
			name: 'German interface',
			sourceLanguage: 'de',
			targetLanguage: 'ru',
		}),
	];
}

type Harness = {
	service: DictionaryService;
	call: <T>(type: RequestType, payload: unknown) => Promise<T>;
	list: (pair?: {
		sourceLanguage: string;
		targetLanguage: string;
	}) => Promise<DictionaryRuleListResult>;
};

type HarnessOptions = {
	repositoryOf?: (database: IDBDatabase) => DictionaryRepository;
	resolveLanguage?: (tag: string) => string;
	builtinValues?: unknown[];
};

async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
	const database = await createTestDictionaryDatabase();
	const service = createDictionaryService({
		repository: (options.repositoryOf ?? ((db) => createDictionaryRepository(db)))(database),
		builtinValues: options.builtinValues ?? builtinValues(),
	});
	const handlers = new Map<RequestType, (payload: never) => unknown>();

	createDictionaryHandlerRegistration(
		service,
		options.resolveLanguage ?? ((tag) => tag),
	)({
		registerHandler: (type: RequestType, handler: (payload: never) => unknown) => {
			handlers.set(type, handler);

			return () => handlers.delete(type);
		},
	} as unknown as MessageRouter);

	const call = <T>(type: RequestType, payload: unknown): Promise<T> => {
		const handler = handlers.get(type);

		if (handler === undefined) {
			return Promise.reject(new Error(`No handler was registered for "${type}".`));
		}

		return Promise.resolve(handler(payload as never)) as Promise<T>;
	};

	return {
		service,
		call,
		list: (pair = EN_RU) => call<DictionaryRuleListResult>('dictionary.rule.list', pair),
	};
}

function saveRule(
	harness: Harness,
	rule: { source: string; target: string; id?: string; enabled?: boolean },
): Promise<DictionaryRuleSaveResult> {
	return harness.call('dictionary.rule.save', { ...EN_RU, ...rule });
}

function deleteRule(harness: Harness, id: string): Promise<DictionaryRuleDeleteResult> {
	return harness.call('dictionary.rule.delete', { ...EN_RU, id });
}

function toggleSet(
	harness: Harness,
	setId: string,
	enabled: boolean,
): Promise<DictionarySetToggleResult> {
	return harness.call('dictionary.set.toggle', { setId, enabled });
}

// Only a layer that cannot be read answers without a snapshot, which no harness here builds.
async function activeSnapshot(harness: Harness): Promise<OverlaySnapshot> {
	const snapshot = await harness.service.overlay.snapshot();

	if (snapshot === null) {
		throw new Error('The dictionary service was expected to read its own store.');
	}

	return snapshot;
}

function targetOf(snapshot: OverlaySnapshot, source: string): string | undefined {
	return snapshot.rules.find((rule) => rule.source === source)?.target;
}

describe('dictionary rule handlers', () => {
	it('creates a user dictionary and keeps its words active for its pair', async () => {
		const harness = await createHarness();
		const created = await harness.call<UserDictionaryCreateResult>('dictionary.user.create', {
			...EN_RU,
			name: 'Product names',
		});
		const added = await harness.call<UserDictionaryWordAddResult>('dictionary.user.word.add', {
			dictionaryId: created.dictionary.id,
			source: 'Glyphlet',
			target: 'Глифлет',
		});
		const updated = await harness.call<UserDictionaryWordUpdateResult>(
			'dictionary.user.word.update',
			{
				dictionaryId: created.dictionary.id,
				id: added.dictionary.words[0]!.id,
				source: 'Glyphlet App',
				target: 'Глифлет App',
			},
		);
		const listed = await harness.call<UserDictionaryListResult>('dictionary.user.list', {});

		expect(updated.dictionary.words).toEqual([
			{ id: expect.any(String), source: 'Glyphlet App', target: 'Глифлет App', enabled: true },
		]);
		expect(listed.dictionaries).toEqual([updated.dictionary]);
		expect(targetOf(await activeSnapshot(harness), 'Glyphlet App')).toBe('Глифлет App');
	});

	it('lists the shipped dictionaries of a pair as switchable rows', async () => {
		const harness = await createHarness();

		const listed = await harness.list();

		expect(listed.sets).toEqual([
			{
				id: 'test.ui-phrases',
				name: 'English interface',
				version: '1',
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				entryCount: 2,
				enabled: true,
			},
		]);
		// The shipped words are listed for the detail screen, without a writable row id of their own.
		expect(listed.words).toEqual([
			{ setId: 'test.ui-phrases', source: 'Skip', target: 'Пропустить', overriddenBy: null },
			{ setId: 'test.ui-phrases', source: 'Close', target: 'Закрыть', overriddenBy: null },
		]);
		expect(listed.rules).toEqual([]);
		expect(listed.diagnostics).toEqual([]);
		// The version a page has to key its cache by is the same one dictionary.state answers.
		expect(listed.state).toEqual(await harness.service.state());
	});

	it('keeps one pair list clear of another', async () => {
		const harness = await createHarness();

		const listed = await harness.list(DE_RU);

		expect(listed.sets.map((set) => set.id)).toEqual(['test.de-ru']);
		expect(listed.words.map((word) => word.source)).toEqual(['Start']);
		expect(listed.rules).toEqual([]);
	});

	it('answers a pair with no phrases at all instead of an error', async () => {
		const harness = await createHarness();

		const listed = await harness.list({ sourceLanguage: 'es', targetLanguage: 'ru' });

		expect(listed.sets).toEqual([]);
		expect(listed.words).toEqual([]);
		expect(listed.rules).toEqual([]);
		expect(listed.state.ruleCount).toBe(3);
	});

	it('reports a shipped set it could not load rather than hiding the gap', async () => {
		const harness = await createHarness({
			builtinValues: [
				createTestBuiltinManifest([createTestBuiltinEntry('Skip', 'Пропустить')]),
				{ schemaVersion: 1, id: 'test.broken' },
			],
		});

		const listed = await harness.list();

		expect(listed.sets.map((set) => set.id)).toEqual(['test.ui-phrases']);
		expect(listed.diagnostics).toEqual([expect.stringContaining('test.broken')]);
	});

	it('turns a saved phrase into an override that replaces the shipped wording', async () => {
		const harness = await createHarness();

		const before = await harness.service.state();

		const saved = await saveRule(harness, { source: 'Skip', target: 'Пропустить страницу' });

		expect(saved.rule).toMatchObject({
			overridesBuiltin: true,
			source: 'Skip',
			target: 'Пропустить страницу',
		});
		// Saving reports the version the change produced, which is what invalidates a page cache.
		expect(saved.state.fingerprint).not.toBe(before.fingerprint);

		const listed = await harness.list();

		expect(listed.rules.map((rule) => [rule.source, rule.overridesBuiltin])).toEqual([
			['Skip', true],
		]);
		expect(listed.words.find((word) => word.source === 'Skip')?.overriddenBy).toMatchObject({
			source: 'Skip',
			target: 'Пропустить страницу',
			overridesBuiltin: true,
		});
	});

	it('hands the next translation the rules an edit just produced', async () => {
		const harness = await createHarness();

		const before = await activeSnapshot(harness);
		const saved = await saveRule(harness, { source: 'Save', target: 'Сохранить' });

		const after = await activeSnapshot(harness);

		expect(before.rules.every((rule) => rule.origin === 'builtin')).toBe(true);
		expect(after.rules.map((rule) => rule.target)).toContain('Сохранить');
		expect(after.fingerprint).toBe(saved.state.fingerprint);
	});

	it('keeps editing the same entry rather than adding a second term', async () => {
		const harness = await createHarness();

		const added = await saveRule(harness, { source: 'Save', target: 'Сохранить' });
		const edited = await saveRule(harness, {
			id: added.rule.id,
			source: 'Save',
			target: 'Сохранить файл',
		});

		expect(edited.rule.id).toBe(added.rule.id);

		const listed = await harness.list();

		expect(listed.rules.filter((rule) => rule.source === 'Save')).toHaveLength(1);
		expect(listed.rules.find((rule) => rule.source === 'Save')?.target).toBe('Сохранить файл');
	});

	it('moves the entry when an edit renames its term', async () => {
		const harness = await createHarness();

		const added = await saveRule(harness, { source: 'Save', target: 'Сохранить' });
		await saveRule(harness, { id: added.rule.id, source: 'Saved', target: 'Сохранено' });

		const listed = await harness.list();

		expect(listed.rules.map((rule) => rule.source)).toContain('Saved');
		expect(listed.rules.map((rule) => rule.source)).not.toContain('Save');
	});

	it('switches an override off without dropping the term', async () => {
		const harness = await createHarness();

		const added = await saveRule(harness, { source: 'Skip', target: 'Пропустить страницу' });
		const disabled = await saveRule(harness, {
			id: added.rule.id,
			source: 'Skip',
			target: 'Пропустить страницу',
			enabled: false,
		});

		expect(disabled.rule.enabled).toBe(false);

		// The entry stays listed so the user can switch it back on, and the phrase itself is still
		// covered by the shipped wording, which is why switching off is not deleting.
		expect((await harness.list()).rules.find((rule) => rule.source === 'Skip')).toMatchObject({
			enabled: false,
		});
		expect(targetOf(await activeSnapshot(harness), 'Skip')).toBe('Пропустить');
	});

	it('refuses to change a shipped phrase in place', async () => {
		const harness = await createHarness();

		await expect(
			saveRule(harness, { id: BUILTIN_SKIP_ID, source: 'Skip', target: 'Wrong' }),
		).rejects.toMatchObject({ code: 'INVALID_PAYLOAD', retryable: false });

		expect(targetOf(await activeSnapshot(harness), 'Skip')).toBe('Пропустить');
	});

	it('refuses to delete a shipped phrase', async () => {
		const harness = await createHarness();

		await expect(deleteRule(harness, BUILTIN_SKIP_ID)).rejects.toMatchObject({
			code: 'INVALID_PAYLOAD',
			retryable: false,
		});

		const snapshot = await activeSnapshot(harness);

		expect(snapshot.rules.some((rule) => rule.source === 'Skip')).toBe(true);
	});

	it('refuses an entry the pair no longer has', async () => {
		const harness = await createHarness();

		await expect(
			saveRule(harness, { id: 'gone', source: 'Skip', target: 'Wrong' }),
		).rejects.toMatchObject({ code: 'RESOURCE_UNAVAILABLE', retryable: false });
	});

	it('restores the shipped phrase when its override is deleted', async () => {
		const harness = await createHarness();

		const added = await saveRule(harness, { source: 'Skip', target: 'Пропустить страницу' });

		const deleted = await deleteRule(harness, added.rule.id);

		expect(deleted.deleted).toBe(true);
		expect((await harness.list()).rules).toEqual([]);
		expect(targetOf(await activeSnapshot(harness), 'Skip')).toBe('Пропустить');
	});

	it('answers a delete of an entry that is already gone as nothing left to remove', async () => {
		const harness = await createHarness();

		const deleted = await deleteRule(harness, 'never-stored');

		expect(deleted.deleted).toBe(false);
		expect(deleted.state).toEqual(await harness.service.state());
	});

	it('names the term a duplicate save collides with', async () => {
		const harness = await createHarness();

		await saveRule(harness, { source: 'Skip', target: 'Пропустить страницу' });

		// Two entries for one term would leave the overlay guessing which one wins, so the second
		// save is refused rather than silently replacing the first.
		await expect(
			saveRule(harness, { source: 'Skip', target: 'Другая фраза' }),
		).rejects.toMatchObject({
			code: 'INVALID_PAYLOAD',
			message: expect.stringContaining('already has a rule'),
			retryable: false,
		});

		expect(targetOf(await activeSnapshot(harness), 'Skip')).toBe('Пропустить страницу');
	});

	it('reports a storage failure as its own reason instead of an unexplained error', async () => {
		const harness = await createHarness({
			repositoryOf: (database) => ({
				...createDictionaryRepository(database),
				saveRule: async () => {
					throw createStorageError('quota-exceeded', 'There is no room left for the phrase.');
				},
			}),
		});

		await expect(saveRule(harness, { source: 'Save', target: 'Сохранить' })).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
			message: 'There is no room left for the phrase.',
			retryable: false,
		});
	});

	it('still lists the shipped dictionaries when the user store cannot be read', async () => {
		const harness = await createHarness({
			repositoryOf: (database) => ({
				...createDictionaryRepository(database),
				listRules: async () => {
					throw new Error('The dictionary store is closed.');
				},
			}),
		});

		const listed = await harness.list();

		expect(listed.sets.map((set) => set.id)).toEqual(['test.ui-phrases']);
		expect(listed.words.map((word) => word.source)).toEqual(['Skip', 'Close']);
		expect(listed.rules).toEqual([]);
		expect(listed.diagnostics).toEqual(['The dictionary store is closed.']);
	});

	it('stores a phrase under the language the translation path resolves it to', async () => {
		const harness = await createHarness({
			resolveLanguage: (tag) => (tag === 'en-US' ? 'en' : tag),
		});

		await harness.call('dictionary.rule.save', {
			sourceLanguage: 'en-US',
			targetLanguage: 'ru',
			source: 'Save',
			target: 'Сохранить',
		});

		const listed = await harness.list();

		// The popup asks about "en", so an alias saved from a page locale has to land in the same list.
		expect(listed.rules.find((rule) => rule.source === 'Save')).toMatchObject({
			sourceLanguage: 'en',
		});
	});

	it('refuses a pair the catalog resolves to one language', async () => {
		const harness = await createHarness({
			resolveLanguage: () => 'en',
		});

		await expect(
			harness.list({ sourceLanguage: 'en-US', targetLanguage: 'en' }),
		).rejects.toMatchObject({
			code: 'INVALID_PAYLOAD',
			retryable: false,
		});
	});
});

describe('dictionary set switch handlers', () => {
	it('switches a whole dictionary and answers with the rows of its pair', async () => {
		const harness = await createHarness();

		const toggled = await toggleSet(harness, 'test.ui-phrases', false);

		expect(toggled.sets).toEqual([
			expect.objectContaining({ id: 'test.ui-phrases', enabled: false }),
		]);
		expect(toggled.state).toEqual(await harness.service.state());
		expect(targetOf(await activeSnapshot(harness), 'Skip')).toBeUndefined();
	});

	it('leaves the other dictionaries alone when one is switched', async () => {
		const harness = await createHarness();

		await toggleSet(harness, 'test.ui-phrases', false);

		const german = await harness.list(DE_RU);

		expect(german.sets.map((set) => [set.id, set.enabled])).toEqual([['test.de-ru', true]]);
		expect(targetOf(await activeSnapshot(harness), 'Start')).toBe('Начать');
	});

	// The switch changes what applies, so the version every cache is keyed by has to move with it.
	it('reports a new version for the switched answer and for the list that follows', async () => {
		const harness = await createHarness();

		const before = await harness.service.state();
		const toggled = await toggleSet(harness, 'test.ui-phrases', false);

		expect(toggled.state.revision).toBe(before.revision + 1);
		expect((await harness.list()).state.fingerprint).toBe(toggled.state.fingerprint);
	});

	it('refuses to switch a dictionary the extension does not ship', async () => {
		const harness = await createHarness();

		await expect(toggleSet(harness, 'test.missing', false)).rejects.toMatchObject({
			code: 'INVALID_PAYLOAD',
			message: 'That built-in dictionary is no longer included.',
			retryable: false,
		});
	});

	it('reports a storage failure behind a switch in its own words', async () => {
		const harness = await createHarness({
			repositoryOf: (database) => ({
				...createDictionaryRepository(database),
				setSetEnabled: async () => {
					throw createStorageError('quota-exceeded', 'There is no room left for the choice.');
				},
			}),
		});

		await expect(toggleSet(harness, 'test.ui-phrases', false)).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
			message: 'There is no room left for the choice.',
		});
	});

	// A phrase whose dictionary is switched off has nothing to restore, so its row must not promise it.
	it('drops the override claim from a saved phrase whose dictionary was switched off', async () => {
		const harness = await createHarness();

		await saveRule(harness, { source: 'Skip', target: 'Пропустить страницу' });
		await toggleSet(harness, 'test.ui-phrases', false);

		expect((await harness.list()).rules.map((rule) => rule.overridesBuiltin)).toEqual([false]);
	});
});
