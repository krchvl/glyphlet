import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { EMPTY_SNAPSHOT } from '@/overlay/snapshot';
import { BUILTIN_OVERLAYS } from '@/overlay/builtin/registry';
import { createDictionaryManager } from './dictionary-manager';
import { createDictionaryRepository } from './dictionary-repository';
import {
	createTestBuiltinEntry,
	createTestBuiltinManifest,
	createTestDictionaryDatabase,
} from './testing';
import { expectStorageError } from '@/background/storage/testing';

const EN_RU = { sourceLanguage: 'en', targetLanguage: 'ru' };
const DE_RU = { sourceLanguage: 'de', targetLanguage: 'ru' };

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

describe('dictionary manager', () => {
	let db: IDBDatabase;
	let manager: ReturnType<typeof createDictionaryManager>;

	beforeEach(async () => {
		db = await createTestDictionaryDatabase();
		manager = createDictionaryManager({
			repository: createDictionaryRepository(db),
			builtinValues: builtinValues(),
		});
	});

	afterEach(() => {
		db.close();
	});

	it('serves the built-in rules with no user storage at all', async () => {
		const snapshot = await manager.snapshot();

		expect(snapshot.rules.map((rule) => rule.source).sort()).toEqual(['Close', 'Skip', 'Start']);
		expect(snapshot.revision).toBe(0);
		expect(snapshot.rules.every((rule) => rule.origin === 'builtin')).toBe(true);
	});

	it('removes a shipped phrase while a suppressed rule stands for it', async () => {
		const rule = await manager.addRule({
			...EN_RU,
			source: 'Skip',
			target: 'Пропустить',
			suppressed: true,
		});

		expect((await manager.snapshot()).rules.map((entry) => entry.source)).toEqual([
			'Start',
			'Close',
		]);
		await manager.removeRule(rule);

		expect((await manager.snapshot()).rules.map((entry) => entry.source).sort()).toEqual([
			'Close',
			'Skip',
			'Start',
		]);
	});

	it('reports each shipped set of a pair as one switchable row', async () => {
		const sets = await manager.listSets(EN_RU);

		expect(sets).toEqual([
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
	});

	// A set ships switched on, so the choice to leave it on costs no stored row: an update that adds
	// phrases to a set still applies them until the user says otherwise.
	it('lists every set when no pair is given, so a state read answers for all of them', async () => {
		const sets = await manager.listSets();

		expect(sets.map((set) => set.id).sort()).toEqual(['test.de-ru', 'test.ui-phrases']);
		expect(sets.every((set) => set.enabled)).toBe(true);
	});

	it('replaces a built-in phrase with the user rule that claims it', async () => {
		await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });

		const snapshot = await manager.snapshot();
		const skip = snapshot.rules.filter((rule) => rule.source === 'Skip');

		expect(skip).toHaveLength(1);
		expect(skip[0]).toMatchObject({ origin: 'user', target: 'Отложить' });
	});

	it('reveals the built-in again when its override is switched off', async () => {
		const override = await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });

		await manager.editRule(override, { enabled: false });

		const skip = (await manager.snapshot()).rules.filter((rule) => rule.source === 'Skip');

		expect(skip).toHaveLength(1);
		expect(skip[0]).toMatchObject({ origin: 'builtin', target: 'Пропустить' });
	});

	it('reveals the built-in again after the override is deleted', async () => {
		const override = await manager.addRule({ ...EN_RU, source: 'Close', target: 'Убрать' });

		expect(await manager.removeRule(override)).toBe(true);

		const close = (await manager.snapshot()).rules.filter((rule) => rule.source === 'Close');

		expect(close).toHaveLength(1);
		expect(close[0]).toMatchObject({ origin: 'builtin' });
	});

	it('changes the snapshot fingerprint on every stored change', async () => {
		const before = await manager.snapshot();
		const override = await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });
		const after = await manager.snapshot();

		expect(after.revision).toBe(before.revision + 1);
		expect(after.fingerprint).not.toBe(before.fingerprint);

		await manager.editRule(override, { target: 'Перенести' });

		expect((await manager.snapshot()).fingerprint).not.toBe(after.fingerprint);
	});

	it('applies the rules of enabled user dictionaries and hides them when switched off', async () => {
		const dictionary = await manager.createUserDictionary('Names', 'en', 'ru');
		const added = await manager.addUserDictionaryWord(dictionary.id, 'Glyphlet', 'Глифлет');
		const updated = await manager.updateUserDictionaryWord(
			dictionary.id,
			added.words[0]!.id,
			'Glyphlet App',
			'Глифлет App',
		);
		const snapshot = await manager.snapshot();

		expect(updated.words).toEqual([
			{
				id: expect.any(String),
				source: 'Glyphlet App',
				target: 'Глифлет App',
				enabled: true,
			},
		]);
		expect(snapshot.rules.filter((rule) => rule.source === 'Glyphlet App')).toMatchObject([
			{ origin: 'user', target: 'Глифлет App' },
		]);
		expect(snapshot.fingerprint).not.toBe(EMPTY_SNAPSHOT.fingerprint);

		await manager.setUserDictionaryEnabled(dictionary.id, false);

		expect(
			(await manager.snapshot()).rules.filter((rule) => rule.source === 'Glyphlet App'),
		).toEqual([]);
	});

	it('lists user dictionaries of every pair with their words', async () => {
		const names = await manager.createUserDictionary('Names', 'en', 'ru');
		await manager.createUserDictionary('German names', 'de', 'ru');
		await manager.addUserDictionaryWord(names.id, 'Glyphlet', 'Глифлет');

		const all = await manager.listUserDictionaries();

		expect(all.map((dictionary) => dictionary.name)).toEqual(['German names', 'Names']);
		expect(all.find((dictionary) => dictionary.id === names.id)?.words).toMatchObject([
			{ source: 'Glyphlet', target: 'Глифлет' },
		]);
	});

	it('reuses one snapshot until the stored rules change', async () => {
		const first = await manager.snapshot();

		expect(await manager.snapshot()).toBe(first);

		await manager.addRule({ ...EN_RU, source: 'Retry', target: 'Повторить' });

		expect(await manager.snapshot()).not.toBe(first);
	});

	it.each(['add', 'edit', 'remove', 'toggle'] as const)(
		'keeps the fresh snapshot when an earlier read finishes after %s',
		async (change) => {
			const previous = await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });
			const repository = createDictionaryRepository(db);
			const captured = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			let delayed = false;
			manager = createDictionaryManager({
				repository: {
					...repository,
					listRules: async (pair) => {
						const read = await repository.listRules(pair);

						if (!delayed) {
							delayed = true;
							captured.resolve();
							await release.promise;
						}

						return read;
					},
				},
				builtinValues: builtinValues(),
			});
			const pending = manager.snapshot();

			await captured.promise;

			switch (change) {
				case 'add':
					await manager.addRule({ ...EN_RU, source: 'Retry', target: 'Повторить' });
					break;
				case 'edit':
					await manager.editRule(previous, { target: 'Перенести' });
					break;
				case 'remove':
					await manager.removeRule(previous);
					break;
				case 'toggle':
					await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });
					break;
			}

			const fresh = await manager.snapshot();

			release.resolve();

			const stale = await pending;

			expect(stale.fingerprint).not.toBe(fresh.fingerprint);
			expect(await manager.snapshot()).toBe(fresh);
		},
	);

	it('keeps the snapshot frozen against in-place edits', async () => {
		const snapshot = await manager.snapshot();
		const rule = snapshot.rules.find((entry) => entry.source === 'Skip');

		expect(() => {
			(rule as { target: string }).target = 'нет';
		}).toThrow();
	});

	it('refuses to delete a built-in rule', async () => {
		const builtins = (await manager.snapshot()).rules.filter((rule) => rule.origin === 'builtin');

		expect(builtins.length).toBeGreaterThan(0);
		await expectStorageError(manager.removeRule(builtins[0]!), 'invalid-argument');
	});

	it('passes a duplicate override back to the caller', async () => {
		await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });

		await expectStorageError(
			manager.addRule({ ...EN_RU, source: 'Skip', target: 'Перенести' }),
			'rule-exists',
		);
	});

	it('lists the saved phrases of a pair with the built-in phrase each one replaces', async () => {
		const override = await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });

		await manager.addRule({ ...EN_RU, source: 'Later', target: 'Позже' });

		const list = await manager.listRules(EN_RU);

		// A shipped phrase is not a row a user can change, so it is named by its set instead of listed.
		expect(list.rules.map((view) => view.rule.source)).toEqual(['Later', 'Skip']);
		expect(
			list.rules.map((view) => [view.rule.source, view.overriddenBuiltin?.target ?? null]),
		).toEqual([
			['Later', null],
			['Skip', 'Пропустить'],
		]);
		expect(list.rules.find((view) => view.rule.id === override.id)?.rule.origin).toBe('user');
	});

	it('lists the shipped words of a pair with the saved rule overriding each one', async () => {
		const override = await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });

		const list = await manager.listRules(EN_RU);

		expect(list.words).toEqual([
			{
				setId: 'test.ui-phrases',
				source: 'Skip',
				target: 'Пропустить',
				overriddenBy: expect.objectContaining({
					id: override.id,
					source: 'Skip',
					target: 'Отложить',
				}),
			},
			{
				setId: 'test.ui-phrases',
				source: 'Close',
				target: 'Закрыть',
				overriddenBy: null,
			},
		]);
	});

	it('lists only the rows and sets of the requested pair', async () => {
		await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });

		const list = await manager.listRules(DE_RU);

		expect(list.rules).toEqual([]);
		expect(list.sets.map((set) => set.id)).toEqual(['test.de-ru']);
	});

	it('drops a broken built-in set and keeps translating with the rest', async () => {
		const broken = createTestBuiltinManifest([{ source: 'Skip' }], { id: 'test.broken' });
		const managerWithBroken = createDictionaryManager({
			repository: createDictionaryRepository(db),
			builtinValues: [broken, ...builtinValues()],
		});

		const snapshot = await managerWithBroken.snapshot();

		expect(snapshot.rules.some((rule) => rule.source === 'Start')).toBe(true);

		const list = await managerWithBroken.listRules(EN_RU);

		expect(list.diagnostics.join('\n')).toContain('test.broken');
	});

	it('falls back to an empty snapshot instead of rejecting when storage is unreadable', async () => {
		const closed = await createTestDictionaryDatabase();

		closed.close();

		const offline = createDictionaryManager({
			repository: createDictionaryRepository(closed),
			builtinValues: builtinValues(),
		});

		expect(await offline.snapshot()).toBe(EMPTY_SNAPSHOT);
	});

	it('still names the shipped dictionaries when the user store cannot be read', async () => {
		const closed = await createTestDictionaryDatabase();

		closed.close();

		const offline = createDictionaryManager({
			repository: createDictionaryRepository(closed),
			builtinValues: builtinValues(),
		});

		const list = await offline.listRules(EN_RU);

		// Nothing about the shipped set depends on the unreadable store, so its row and its default
		// position stay on screen while the reason for the missing phrases is reported.
		expect(list.rules).toEqual([]);
		expect(list.sets.map((set) => [set.id, set.enabled])).toEqual([['test.ui-phrases', true]]);
		expect(list.diagnostics.length).toBeGreaterThan(0);
	});

	it('carries the shipped pilot set into the snapshot', async () => {
		const pilot = createDictionaryManager({
			repository: createDictionaryRepository(db),
			builtinValues: BUILTIN_OVERLAYS,
		});

		const snapshot = await pilot.snapshot();

		expect(snapshot.rules.length).toBeGreaterThan(0);
		expect(snapshot.rules.every((rule) => rule.origin === 'builtin')).toBe(true);
		expect(snapshot.rules.every((rule) => rule.sourceLanguage === 'en')).toBe(true);
		expect(snapshot.rules.some((rule) => rule.source === 'Skip')).toBe(true);
	});

	it('takes a switched-off dictionary out of what the translator sees', async () => {
		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		const snapshot = await manager.snapshot();

		expect(snapshot.rules.map((rule) => rule.source)).toEqual(['Start']);

		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: true });

		expect((await manager.snapshot()).rules.map((rule) => rule.source).sort()).toEqual([
			'Close',
			'Skip',
			'Start',
		]);
	});

	// The switch is a change to what applies, so it must cost every cached answer the old wording
	// produced (dictionaries.md §9).
	it('moves the revision when a dictionary is switched, and only then', async () => {
		const before = await manager.snapshot();

		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		const off = await manager.snapshot();

		expect(off.revision).toBe(before.revision + 1);
		expect(off.fingerprint).not.toBe(before.fingerprint);

		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		expect((await manager.snapshot()).revision).toBe(off.revision);
	});

	it('keeps the choice across a fresh manager over the same store', async () => {
		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		const reopened = createDictionaryManager({
			repository: createDictionaryRepository(db),
			builtinValues: builtinValues(),
		});

		expect((await reopened.listSets(EN_RU))[0]?.enabled).toBe(false);
		expect((await reopened.snapshot()).rules.map((rule) => rule.source)).toEqual(['Start']);
	});

	it('answers a switch with the dictionaries of that direction', async () => {
		const sets = await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		expect(sets.map((set) => [set.id, set.enabled])).toEqual([['test.ui-phrases', false]]);
	});

	it('refuses to switch a dictionary the extension does not ship', async () => {
		await expectStorageError(
			manager.setSetEnabled({ setId: 'test.missing', enabled: false }),
			'invalid-argument',
		);
	});

	// A saved phrase only promises to restore shipped wording while that wording is active.
	it('stops calling a saved phrase a replacement once its dictionary is off', async () => {
		const override = await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });

		expect(manager.isOverridingBuiltin(override)).toBe(true);

		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		expect(manager.isOverridingBuiltin(override)).toBe(false);

		const list = await manager.listRules(EN_RU);

		expect(list.rules[0]?.overriddenBuiltin).toBeNull();
		expect(list.words.find((word) => word.source === 'Skip')?.overriddenBy?.id).toBe(override.id);
	});

	it('ignores an earlier set-state read when remembering a newer dictionary switch', async () => {
		const override = await manager.addRule({ ...EN_RU, source: 'Skip', target: 'Отложить' });
		const repository = createDictionaryRepository(db);
		const captured = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let delayed = false;
		manager = createDictionaryManager({
			repository: {
				...repository,
				listSetStates: async () => {
					const states = await repository.listSetStates();

					if (!delayed) {
						delayed = true;
						captured.resolve();
						await release.promise;
					}

					return states;
				},
			},
			builtinValues: builtinValues(),
		});
		const pending = manager.listSets(EN_RU);

		await captured.promise;
		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		expect(manager.isOverridingBuiltin(override)).toBe(false);

		release.resolve();
		await pending;

		expect(manager.isOverridingBuiltin(override)).toBe(false);
	});

	// Ids come from the manifest rather than from storage, so a write naming a shipped phrase is
	// refused the same way whether or not its dictionary is switched on.
	it('recognises a shipped phrase id whatever its dictionary does', async () => {
		await manager.setSetEnabled({ setId: 'test.ui-phrases', enabled: false });

		expect(manager.ownsBuiltinRule('test.ui-phrases:0')).toBe(true);
		expect(manager.ownsBuiltinRule('test.ui-phrases:9')).toBe(false);
		expect(manager.ownsBuiltinRule('made-up')).toBe(false);
	});
});
