// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { DictionarySection } from './DictionarySection';
import type { DictionarySectionProps } from './DictionarySection';
import type {
	DictionaryBuiltinSetEntry,
	DictionaryRuleEntry,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionarySetToggleResult,
	DictionaryStateResult,
} from '@/shared/messaging';
import type { LanguagePair } from '@/shared/languages';

// The section hosts the pair picker, whose layout effect scrolls and whose Combobox reads
// innerText; jsdom has neither the scroll methods nor ResizeObserver.
beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

	Object.defineProperty(HTMLElement.prototype, 'innerText', {
		get() {
			return this.textContent;
		},
		configurable: true,
	});
});

const PAIR: LanguagePair = { sourceLanguage: 'en', targetLanguage: 'ru' };

const PAIRS: LanguagePair[] = [
	PAIR,
	{ sourceLanguage: 'ru', targetLanguage: 'en' },
	{ sourceLanguage: 'en', targetLanguage: 'es' },
];

const SET_ID = 'glyphlet.en-ru.ui-phrases';
const SET_NAME = 'Glyphlet Surfing';
const SWITCH_NAME = `${SET_NAME} built-in dictionary`;

const LIMIT_NOTE =
	'A saved phrase replaces a sentence that matches it completely. Inside a longer sentence the wording stays as the translation gives it.';
const DIAGNOSTIC_NOTE = 'A built-in dictionary could not be read, so its phrases are not applied.';
const MISSING_SET_MESSAGE = 'That built-in dictionary is no longer included.';

type PairShape = { sourceLanguage: string; targetLanguage: string };

// A shipped dictionary as the background knows it: the phrases stay inside it, so all the interface
// is given is their number and whether the dictionary is switched on.
type SetSpec = PairShape & {
	id: string;
	name: string;
	phrases: string[];
	enabled: boolean;
};

function surfingSet(overrides: Partial<SetSpec> = {}): SetSpec {
	return {
		id: SET_ID,
		name: SET_NAME,
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		phrases: ['Skip', 'Close'],
		enabled: true,
		...overrides,
	};
}

function userRow(overrides: Partial<DictionaryRuleEntry> = {}): DictionaryRuleEntry {
	return {
		id: 'user-1',
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		source: 'Skip',
		target: 'Пропустить',
		enabled: true,
		overridesBuiltin: false,
		...overrides,
	};
}

function inPair(entry: PairShape, pair: PairShape): boolean {
	return (
		entry.sourceLanguage === pair.sourceLanguage && entry.targetLanguage === pair.targetLanguage
	);
}

// A stand-in for the background list: it answers with the dictionaries of the pair plus the user's
// own phrases, and calls a phrase an override only while a dictionary shipping it is switched on.
function createStore(specs: SetSpec[] = [surfingSet()]) {
	const sets = specs.map((set) => ({ ...set }));
	const userRows: DictionaryRuleEntry[] = [];

	let revision = 0;
	let diagnostics: string[] = [];

	function state(): DictionaryStateResult {
		const shipped = sets
			.filter((set) => set.enabled)
			.reduce((count, set) => count + set.phrases.length, 0);

		return {
			fingerprint: `f${revision}`.padEnd(16, '0'),
			builtinDigest: 'b'.repeat(16),
			revision,
			ruleCount: shipped + userRows.length,
			pairCount: 1,
			mapperId: 'sentence-spans',
			canMapPartial: false,
		};
	}

	function entries(pair: PairShape): DictionaryBuiltinSetEntry[] {
		return sets
			.filter((set) => inPair(set, pair))
			.map((set) => ({
				id: set.id,
				name: set.name,
				version: '1',
				sourceLanguage: set.sourceLanguage,
				targetLanguage: set.targetLanguage,
				entryCount: set.phrases.length,
				enabled: set.enabled,
			}));
	}

	function covers(pair: PairShape, source: string): boolean {
		return sets.some((set) => set.enabled && inPair(set, pair) && set.phrases.includes(source));
	}

	function rows(pair: PairShape): DictionaryRuleEntry[] {
		return userRows
			.filter((row) => inPair(row, pair))
			.map((row) => ({ ...row, overridesBuiltin: covers(row, row.source) }));
	}

	const loadRules = vi.fn(
		async (sourceLanguage: string, targetLanguage: string): Promise<DictionaryRuleListResult> => ({
			sets: entries({ sourceLanguage, targetLanguage }),
			rules: rows({ sourceLanguage, targetLanguage }),
			diagnostics: [...diagnostics],
			state: state(),
		}),
	);

	const saveRule = vi.fn(async (payload: DictionaryRuleSavePayload) => {
		const existing =
			payload.id === undefined
				? undefined
				: userRows.find((row) => row.id === payload.id && inPair(row, payload));
		const saved: DictionaryRuleEntry = {
			id: existing?.id ?? `user-${userRows.length + 1}`,
			sourceLanguage: payload.sourceLanguage,
			targetLanguage: payload.targetLanguage,
			source: payload.source,
			target: payload.target,
			enabled: payload.enabled ?? existing?.enabled ?? true,
			overridesBuiltin: covers(payload, payload.source),
		};

		if (existing === undefined) {
			userRows.push(saved);
		} else {
			userRows[userRows.indexOf(existing)] = saved;
		}

		revision += 1;

		return { rule: { ...saved }, state: state() };
	});

	const deleteRule = vi.fn(async (sourceLanguage: string, targetLanguage: string, id: string) => {
		const index = userRows.findIndex(
			(row) => row.id === id && inPair(row, { sourceLanguage, targetLanguage }),
		);

		if (index !== -1) {
			userRows.splice(index, 1);
		}

		revision += 1;

		return { deleted: index !== -1, state: state() };
	});

	async function applyToggle(setId: string, enabled: boolean): Promise<DictionarySetToggleResult> {
		const set = sets.find((candidate) => candidate.id === setId);

		if (set === undefined) {
			throw { code: 'INVALID_PAYLOAD', message: MISSING_SET_MESSAGE };
		}

		if (set.enabled !== enabled) {
			set.enabled = enabled;
			revision += 1;
		}

		return { sets: entries(set), state: state() };
	}

	const toggleSet = vi.fn(applyToggle);

	return {
		loadRules,
		saveRule,
		deleteRule,
		toggleSet,
		applyToggle,
		rules: () => rows(PAIR),
		addUserRow(row: DictionaryRuleEntry) {
			userRows.push({ ...row });
		},
		setDiagnostics(value: string[]) {
			diagnostics = value;
		},
	};
}

function renderSection(
	store: ReturnType<typeof createStore>,
	overrides: Partial<DictionarySectionProps> = {},
) {
	render(
		// The section hosts the pair picker through a portal aimed at the popup root, so the test
		// tree stands in for the `.popup` element the App provides.
		<div className="popup">
			<DictionarySection
				currentPair={PAIR}
				availablePairs={PAIRS}
				loadRules={store.loadRules}
				saveRule={store.saveRule}
				deleteRule={store.deleteRule}
				toggleSet={store.toggleSet}
				{...overrides}
			/>
		</div>,
	);
}

function field(name: string): HTMLInputElement {
	const input = screen.getByLabelText(name);

	if (!(input instanceof HTMLInputElement)) {
		throw new Error(`${name} is not a text field.`);
	}

	return input;
}

function switchControl(): HTMLElement {
	return screen.getByRole('switch', { name: SWITCH_NAME });
}

function emptyMessage(pairLabel: string): Promise<HTMLElement> {
	return screen.findByText(
		`No saved phrases for ${pairLabel} yet. A saved phrase is used before a built-in dictionary.`,
	);
}

async function openAddForm() {
	await emptyMessage('English → Russian');
	await userEvent.click(screen.getByRole('button', { name: 'Add phrase' }));
}

afterEach(() => {
	cleanup();
});

describe('DictionarySection', () => {
	it('shows a built-in dictionary as one row the user switches', async () => {
		const store = createStore();

		renderSection(store);

		expect(await screen.findByText(SET_NAME)).toBeInTheDocument();
		expect(screen.getByText('EN → RU · 2 phrases')).toBeInTheDocument();
		expect(switchControl()).toBeChecked();
		expect(store.loadRules).toHaveBeenCalledWith('en', 'ru');
	});

	it('keeps the phrases of a built-in dictionary out of the list', async () => {
		const store = createStore();

		renderSection(store);

		await screen.findByText(SET_NAME);

		expect(screen.queryByText('Close')).toBeNull();
		expect(screen.queryByText('Built-in, read-only')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Save as my phrase' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Edit phrase' })).toBeNull();
	});

	it('switches a built-in dictionary off and reads the pair again', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await screen.findByText(SET_NAME);
		await user.click(switchControl());

		expect(store.toggleSet).toHaveBeenCalledWith(SET_ID, false);
		await waitFor(() => expect(switchControl()).not.toBeChecked());
		expect(store.loadRules).toHaveBeenCalledTimes(2);
	});

	it('switches a dictionary back on and keeps the switch as its only control', async () => {
		const user = userEvent.setup();
		const store = createStore([surfingSet({ enabled: false })]);

		renderSection(store);

		await screen.findByText(SET_NAME);
		expect(switchControl()).not.toBeChecked();

		await user.click(switchControl());

		expect(store.toggleSet).toHaveBeenCalledWith(SET_ID, true);
		await waitFor(() => expect(switchControl()).toBeChecked());
	});

	it('says a dictionary of one phrase as one phrase', async () => {
		const store = createStore([surfingSet({ phrases: ['Skip'] })]);

		renderSection(store);

		expect(await screen.findByText('EN → RU · 1 phrase')).toBeInTheDocument();
	});

	it('treats a saved phrase as an override only while its dictionary is switched on', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.addUserRow(userRow({ target: 'Пропустить шаг' }));

		renderSection(store);

		await screen.findByText('Пропустить шаг');
		expect(screen.getByText('Replaces a built-in phrase')).toBeInTheDocument();

		await user.click(switchControl());

		// With nothing shipped left to stand in for it, the row is a phrase of its own again, so
		// removing it no longer promises to bring a built-in wording back.
		await waitFor(() => expect(screen.queryByText('Replaces a built-in phrase')).toBeNull());
		expect(store.rules()[0]).toMatchObject({ overridesBuiltin: false });
	});

	it('leaves the switch where it was and names a switch the background refused', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.toggleSet.mockRejectedValueOnce({
			code: 'RESOURCE_UNAVAILABLE',
			message: MISSING_SET_MESSAGE,
		});

		renderSection(store);

		await screen.findByText(SET_NAME);
		await user.click(switchControl());

		expect(await screen.findByText(MISSING_SET_MESSAGE)).toBeInTheDocument();
		expect(switchControl()).toBeChecked();
	});

	it('falls back to its own line when a switch failure has no wording for the screen', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.toggleSet.mockRejectedValueOnce({
			code: 'SENDER_NOT_ALLOWED',
			message: 'sender refused',
		});

		renderSection(store);

		await screen.findByText(SET_NAME);
		await user.click(switchControl());

		expect(
			await screen.findByText('Couldn’t change this dictionary. Try again.'),
		).toBeInTheDocument();
	});

	it('holds every other control still while a dictionary is being switched', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.addUserRow(userRow({ id: 'user-9', source: 'Destinations', target: 'Направления' }));

		let release: () => void = () => {};

		store.toggleSet.mockImplementationOnce(
			(setId: string, enabled: boolean) =>
				new Promise<DictionarySetToggleResult>((resolve) => {
					release = () => {
						void store.applyToggle(setId, enabled).then(resolve);
					};
				}),
		);

		renderSection(store);

		await screen.findByText('Destinations');
		await user.click(switchControl());

		await waitFor(() => expect(switchControl()).toBeDisabled());
		expect(screen.getByRole('button', { name: 'Edit phrase' })).toBeDisabled();

		release();

		await waitFor(() => expect(switchControl()).not.toBeChecked());
		expect(screen.getByRole('button', { name: 'Edit phrase' })).toBeEnabled();
		expect(store.toggleSet).toHaveBeenCalledTimes(1);
	});

	it('offers no switch to move when no backend can switch a dictionary', async () => {
		const store = createStore();

		renderSection(store, { toggleSet: undefined });

		await screen.findByText(SET_NAME);

		expect(switchControl()).toBeDisabled();
	});

	it('adds a phrase and reloads the list', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await emptyMessage('English → Russian');
		await user.click(screen.getByRole('button', { name: 'Add phrase' }));
		await user.type(field('Term'), 'Saved successfully.');
		await user.type(field('Use this translation'), 'Успешно сохранено.');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(await screen.findByText('Saved successfully.')).toBeInTheDocument();
		expect(store.saveRule).toHaveBeenCalledWith({
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			source: 'Saved successfully.',
			target: 'Успешно сохранено.',
		});
	});

	it('keeps the typed phrase and names the collision the background reported', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await emptyMessage('English → Russian');
		await user.click(screen.getByRole('button', { name: 'Add phrase' }));

		store.saveRule.mockRejectedValueOnce({
			code: 'INVALID_PAYLOAD',
			message: 'Pair "en → ru" already has a rule for this term.',
		});

		await user.type(field('Term'), 'Destinations');
		await user.type(field('Use this translation'), 'Направления');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(
			await screen.findByText('Pair "en → ru" already has a rule for this term.'),
		).toBeInTheDocument();
		expect(field('Term')).toHaveValue('Destinations');
		expect(store.rules()).toHaveLength(0);
	});

	it('falls back to its own line when a save failure has no wording for the screen', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await openAddForm();

		store.saveRule.mockRejectedValueOnce({ code: 'SENDER_NOT_ALLOWED', message: 'sender refused' });

		await user.type(field('Term'), 'Destinations');
		await user.type(field('Use this translation'), 'Направления');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(await screen.findByText('Couldn’t save this phrase.')).toBeInTheDocument();
	});

	it('asks for both fields before it writes anything', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await openAddForm();
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(
			await screen.findByText('Enter both the phrase and its translation.'),
		).toBeInTheDocument();
		expect(store.saveRule).not.toHaveBeenCalled();
	});

	it('starts an override by adding the phrase a dictionary already ships', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await screen.findByText(SET_NAME);
		await user.click(screen.getByRole('button', { name: 'Add phrase' }));
		await user.type(field('Term'), 'Skip');
		await user.type(field('Use this translation'), 'Пропустить шаг');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(await screen.findByText('Replaces a built-in phrase')).toBeInTheDocument();
		expect(store.rules().map((row) => [row.source, row.target])).toEqual([
			['Skip', 'Пропустить шаг'],
		]);
	});

	it('edits a saved phrase without adding a second row', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.addUserRow(userRow({ id: 'user-1', source: 'Destinations', target: 'Направления' }));

		renderSection(store);

		await screen.findByText('Destinations');
		await user.click(screen.getByRole('button', { name: 'Edit phrase' }));

		expect(field('Term')).toHaveValue('Destinations');

		await user.clear(field('Use this translation'));
		await user.type(field('Use this translation'), 'Пункты назначения');
		await user.click(screen.getByRole('button', { name: 'Save' }));

		expect(await screen.findByText('Пункты назначения')).toBeInTheDocument();
		expect(store.saveRule.mock.calls[0]![0]).toMatchObject({ id: 'user-1' });
		expect(store.rules()).toHaveLength(1);
	});

	it('turns a saved phrase off and reports it as off', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.addUserRow(userRow({ id: 'user-1' }));

		renderSection(store);

		await screen.findByText('Skip');
		await user.click(screen.getByRole('button', { name: 'Turn off phrase' }));

		expect(await screen.findByText('Turned off')).toBeInTheDocument();
		expect(store.saveRule).toHaveBeenCalledWith({
			id: 'user-1',
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			source: 'Skip',
			target: 'Пропустить',
			enabled: false,
		});
		expect(store.rules()[0]).toMatchObject({ enabled: false });
	});

	it('removes a phrase only after an inline confirmation', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.addUserRow(userRow({ id: 'user-1', target: 'Пропустить шаг' }));

		renderSection(store);

		await screen.findByText('Пропустить шаг');
		await user.click(screen.getByRole('button', { name: 'Restore built-in phrase' }));

		expect(screen.getByRole('button', { name: 'Confirm remove' })).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Confirm remove' }));

		await waitFor(() => expect(store.rules()).toHaveLength(0));
		expect(store.deleteRule).toHaveBeenCalledWith('en', 'ru', 'user-1');
		// The shipped wording needs no row of its own to come back: the dictionary is still on.
		expect(await screen.findByText(SET_NAME)).toBeInTheDocument();
		expect(switchControl()).toBeChecked();
	});

	it('cancels a removal before it reaches the background', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.addUserRow(userRow({ id: 'user-1', source: 'Destinations', target: 'Направления' }));

		renderSection(store);

		await screen.findByText('Destinations');
		await user.click(screen.getByRole('button', { name: 'Remove phrase' }));
		expect(screen.getByRole('button', { name: 'Confirm remove' })).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(screen.getByText('Destinations')).toBeInTheDocument();
		expect(store.deleteRule).not.toHaveBeenCalled();
	});

	it('re-reads the list for the pair chosen in the section', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await screen.findByText(SET_NAME);
		await user.click(screen.getByLabelText('Phrase languages: target'));

		const dialog = screen.getByRole('dialog', { name: 'Choose phrase target language' });

		expect(dialog).toHaveClass('gl-language-picker--open');
		await user.click(screen.getByRole('option', { name: 'Spanish' }));

		await waitFor(() => expect(store.loadRules).toHaveBeenLastCalledWith('en', 'es'));
		expect(await emptyMessage('English → Spanish')).toBeInTheDocument();
		// A dictionary belongs to its own direction, so a pair without one shows no switch.
		expect(screen.queryByRole('switch')).toBeNull();
	});

	it('follows a new source to a pair the catalog offers', async () => {
		const user = userEvent.setup();
		const store = createStore();

		renderSection(store);

		await screen.findByText(SET_NAME);
		await user.click(screen.getByLabelText('Phrase languages: source'));
		await user.click(screen.getByRole('option', { name: 'Russian' }));

		await waitFor(() => expect(store.loadRules).toHaveBeenLastCalledWith('ru', 'en'));
	});

	// The rows belong to the direction they were read for, so a pair that is still arriving shows
	// nothing rather than the phrases of the pair the user moved away from.
	it('drops the rows of the pair left behind while the new pair is being read', async () => {
		const user = userEvent.setup();
		const store = createStore();
		let reads = 0;
		let release = () => {};

		const gated = vi.fn(
			(sourceLanguage: string, targetLanguage: string): Promise<DictionaryRuleListResult> => {
				const answer = store.loadRules(sourceLanguage, targetLanguage);

				reads += 1;

				if (reads === 1) {
					return answer;
				}

				return new Promise<DictionaryRuleListResult>((resolve) => {
					release = () => {
						void answer.then(resolve);
					};
				});
			},
		);

		renderSection(store, { loadRules: gated });

		await screen.findByText(SET_NAME);
		await user.click(screen.getByLabelText('Phrase languages: target'));
		await user.click(screen.getByRole('option', { name: 'Spanish' }));

		expect(screen.getByText('Loading phrases…')).toBeInTheDocument();
		expect(screen.queryByText(SET_NAME)).toBeNull();

		release();

		expect(await emptyMessage('English → Spanish')).toBeInTheDocument();
	});

	it('offers a retry instead of an empty list when the read fails', async () => {
		const user = userEvent.setup();
		const store = createStore();

		store.loadRules.mockRejectedValueOnce(new Error('unavailable'));

		renderSection(store);

		expect(await screen.findByText('Couldn’t load these phrases. Try again.')).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Try again' }));

		expect(await screen.findByText(SET_NAME)).toBeInTheDocument();
		expect(store.loadRules).toHaveBeenCalledTimes(2);
	});

	it('says a built-in dictionary is unusable without repeating its internal reason', async () => {
		const store = createStore();

		store.setDiagnostics(['glyphlet.en-ru.ui-phrases: manifest schema version 9 is unknown']);

		renderSection(store);

		await screen.findByText(SET_NAME);

		expect(screen.getByText(DIAGNOSTIC_NOTE)).toBeInTheDocument();
		expect(screen.queryByText(/manifest schema/)).toBeNull();
	});

	it('states the whole-phrase limit where the pair has saved phrases and not where it has none', async () => {
		const empty = createStore();

		const { unmount } = render(
			<DictionarySection
				currentPair={PAIR}
				availablePairs={PAIRS}
				loadRules={empty.loadRules}
				saveRule={empty.saveRule}
				deleteRule={empty.deleteRule}
				toggleSet={empty.toggleSet}
			/>,
		);

		await emptyMessage('English → Russian');
		expect(screen.queryByText(LIMIT_NOTE)).toBeNull();

		unmount();
		cleanup();

		const filled = createStore();

		filled.addUserRow(userRow());

		renderSection(filled);

		await screen.findByText('Skip');
		expect(screen.getByText(LIMIT_NOTE)).toBeInTheDocument();
	});

	it('hides the editing controls when no backend can store them', async () => {
		const store = createStore();

		renderSection(store, { saveRule: undefined, deleteRule: undefined });

		await screen.findByText(SET_NAME);

		expect(screen.queryByRole('button', { name: 'Add phrase' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Edit phrase' })).toBeNull();
		expect(switchControl()).toBeEnabled();
	});
});
