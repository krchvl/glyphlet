// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BuiltinDictionaryDetail } from './BuiltinDictionaryDetail';
import type {
	DictionaryBuiltinSetEntry,
	DictionaryBuiltinWord,
	DictionaryRuleEntry,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
} from '@/shared/messaging';

const PAIR = { sourceLanguage: 'en', targetLanguage: 'ru' };

function setEntry(overrides: Partial<DictionaryBuiltinSetEntry> = {}): DictionaryBuiltinSetEntry {
	return {
		id: 'builtin-en-ru',
		name: 'English interface',
		version: '1',
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		entryCount: 2,
		enabled: true,
		...overrides,
	};
}

function builtinWords(setId = 'builtin-en-ru'): DictionaryBuiltinWord[] {
	return [
		{ setId, source: 'Skip', target: 'Пропустить', overriddenBy: null },
		{ setId, source: 'Close', target: 'Закрыть', overriddenBy: null },
	];
}

function createHarness(
	initial: {
		sets?: DictionaryBuiltinSetEntry[];
		words?: DictionaryBuiltinWord[];
		rules?: DictionaryRuleEntry[];
	} = {},
) {
	const sets = (initial.sets ?? [setEntry()]).map((set) => ({ ...set }));
	const baseWords = (initial.words ?? builtinWords()).map((word) => ({ ...word }));
	const rules = (initial.rules ?? []).map((rule) => ({ ...rule }));
	let nextId = rules.length + 1;

	function listing(): DictionaryRuleListResult {
		const activeWords = baseWords.map((word) => {
			const override = rules.find((rule) => rule.source === word.source) ?? null;
			return { ...word, overriddenBy: override };
		});

		return {
			sets: sets.map((set) => ({ ...set })),
			words: activeWords,
			rules: rules.map((rule) => ({
				...rule,
				overridesBuiltin: activeWords.some((word) => word.source === rule.source),
			})),
			diagnostics: [],
			state: {} as never,
		};
	}

	const loadRules = vi.fn(async () => listing());
	const saveRule = vi.fn(async (payload: DictionaryRuleSavePayload) => {
		const existingIndex =
			payload.id === undefined ? -1 : rules.findIndex((rule) => rule.id === payload.id);
		const rule: DictionaryRuleEntry = {
			id: payload.id ?? `rule-${nextId++}`,
			sourceLanguage: payload.sourceLanguage,
			targetLanguage: payload.targetLanguage,
			source: payload.source,
			target: payload.target,
			enabled: payload.enabled ?? true,
			suppressed: payload.suppressed ?? false,
			dictionaryId: null,
			overridesBuiltin: baseWords.some((word) => word.source === payload.source),
		};

		if (existingIndex >= 0) {
			rules[existingIndex] = rule;
		} else {
			rules.push(rule);
		}

		return { rule, state: {} as never };
	});
	const deleteRule = vi.fn(async (_source: string, _target: string, id: string) => {
		const index = rules.findIndex((rule) => rule.id === id);

		if (index >= 0) {
			rules.splice(index, 1);
		}

		return { deleted: index >= 0, state: {} as never };
	});
	const toggleSet = vi.fn(async (setId: string, enabled: boolean) => {
		const set = sets.find((entry) => entry.id === setId);
		if (set !== undefined) {
			set.enabled = enabled;
		}

		return { sets: sets.map((entry) => ({ ...entry })), state: {} as never };
	});

	return { loadRules, saveRule, deleteRule, toggleSet };
}

function renderDetail(backend: ReturnType<typeof createHarness>) {
	render(
		<BuiltinDictionaryDetail
			setId="builtin-en-ru"
			currentPair={PAIR}
			loadRules={backend.loadRules}
			saveRule={backend.saveRule}
			deleteRule={backend.deleteRule}
			toggleSet={backend.toggleSet}
		/>,
	);
}

describe('BuiltinDictionaryDetail', () => {
	afterEach(() => cleanup());

	it('shows shipped words and custom words', async () => {
		const backend = createHarness({
			rules: [
				{
					id: 'rule-1',
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					source: 'Destinations',
					target: 'Пункты назначения',
					enabled: true,
					suppressed: false,
					dictionaryId: null,
					overridesBuiltin: false,
				},
			],
		});
		renderDetail(backend);

		expect(await screen.findByRole('button', { name: 'Add word' })).toBeInTheDocument();
		expect(screen.getByText('Skip')).toBeInTheDocument();
		expect(screen.getByText('Пропустить')).toBeInTheDocument();
		expect(screen.getByText('Custom words')).toBeInTheDocument();
		expect(screen.getByText('Destinations')).toBeInTheDocument();
		expect(screen.getByText('Пункты назначения')).toBeInTheDocument();
	});

	it('keeps words of user dictionaries out of the custom words list', async () => {
		const backend = createHarness({
			rules: [
				{
					id: 'rule-1',
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					source: 'Destinations',
					target: 'Пункты назначения',
					enabled: true,
					suppressed: false,
					dictionaryId: 'dict-1',
					overridesBuiltin: false,
				},
			],
		});
		renderDetail(backend);

		expect(await screen.findByRole('button', { name: 'Add word' })).toBeInTheDocument();
		expect(screen.queryByText('Custom words')).toBeNull();
		expect(screen.queryByText('Destinations')).toBeNull();
	});

	it('overrides a shipped word, edits the override, and removes it to restore the shipped wording', async () => {
		const backend = createHarness();
		renderDetail(backend);

		expect(await screen.findByRole('button', { name: 'Override Skip' })).toBeInTheDocument();
		fireEvent.click(screen.getByRole('button', { name: 'Override Skip' }));
		const overrideDialog = screen.getByRole('dialog', { name: 'Override word' });
		expect(within(overrideDialog).getByLabelText('Word')).toHaveAttribute('readonly');
		expect(within(overrideDialog).getByLabelText('Translation')).toHaveValue('Пропустить');
		fireEvent.change(within(overrideDialog).getByLabelText('Translation'), {
			target: { value: 'Отложить' },
		});
		fireEvent.click(within(overrideDialog).getByRole('button', { name: 'Save' }));

		await waitFor(() =>
			expect(backend.saveRule).toHaveBeenCalledWith({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				source: 'Skip',
				target: 'Отложить',
			}),
		);
		expect(await screen.findByRole('button', { name: 'Edit Skip' })).toBeInTheDocument();
		expect(screen.getByText('Отложить')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Edit Skip' }));
		const editOverrideDialog = screen.getByRole('dialog', { name: 'Override word' });
		fireEvent.change(within(editOverrideDialog).getByLabelText('Translation'), {
			target: { value: 'Перенести' },
		});
		fireEvent.click(within(editOverrideDialog).getByRole('button', { name: 'Save' }));

		await waitFor(() =>
			expect(backend.saveRule).toHaveBeenLastCalledWith({
				id: 'rule-1',
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				source: 'Skip',
				target: 'Перенести',
			}),
		);

		fireEvent.click(await screen.findByRole('button', { name: 'Remove Skip' }));
		fireEvent.click(
			within(screen.getByRole('group', { name: 'Remove Skip' })).getByRole('button', {
				name: 'Delete',
			}),
		);

		await waitFor(() => expect(backend.deleteRule).toHaveBeenCalledWith('en', 'ru', 'rule-1'));
		expect(await screen.findByRole('button', { name: 'Override Skip' })).toBeInTheDocument();
		expect(screen.getByText('Пропустить')).toBeInTheDocument();
	});

	it('removes a shipped word and restores it', async () => {
		const backend = createHarness();
		renderDetail(backend);

		fireEvent.click(await screen.findByRole('button', { name: 'Remove Skip' }));
		fireEvent.click(
			within(screen.getByRole('group', { name: 'Remove Skip' })).getByRole('button', {
				name: 'Delete',
			}),
		);

		await waitFor(() =>
			expect(backend.saveRule).toHaveBeenCalledWith({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				source: 'Skip',
				target: 'Пропустить',
				suppressed: true,
			}),
		);
		expect(await screen.findByText('Removed')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Override Skip' })).toBeNull();

		fireEvent.click(screen.getByRole('button', { name: 'Restore Skip' }));

		await waitFor(() => expect(backend.deleteRule).toHaveBeenCalledWith('en', 'ru', 'rule-1'));
		expect(await screen.findByRole('button', { name: 'Override Skip' })).toBeInTheDocument();
		expect(screen.getByText('Пропустить')).toBeInTheDocument();
	});

	it('adds a custom word and edits and removes it', async () => {
		const backend = createHarness();
		renderDetail(backend);

		await screen.findByRole('button', { name: 'Add word' });
		fireEvent.click(screen.getByRole('button', { name: 'Add word' }));
		const addDialog = screen.getByRole('dialog', { name: 'Add word' });
		fireEvent.change(within(addDialog).getByLabelText('Word'), { target: { value: 'Later' } });
		fireEvent.change(within(addDialog).getByLabelText('Translation'), {
			target: { value: 'Позже' },
		});
		fireEvent.click(within(addDialog).getByRole('button', { name: 'Save' }));

		await waitFor(() =>
			expect(backend.saveRule).toHaveBeenCalledWith({
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				source: 'Later',
				target: 'Позже',
			}),
		);
		expect(await screen.findByText('Later')).toBeInTheDocument();
		expect(screen.getByText('Custom words')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Edit Later' }));
		const customDialog = screen.getByRole('dialog', { name: 'Edit word' });
		expect(within(customDialog).getByLabelText('Word')).not.toHaveAttribute('readonly');
		fireEvent.change(within(customDialog).getByLabelText('Translation'), {
			target: { value: 'Попозже' },
		});
		fireEvent.click(within(customDialog).getByRole('button', { name: 'Save' }));

		await waitFor(() =>
			expect(backend.saveRule).toHaveBeenLastCalledWith({
				id: 'rule-1',
				sourceLanguage: 'en',
				targetLanguage: 'ru',
				source: 'Later',
				target: 'Попозже',
			}),
		);

		fireEvent.click(await screen.findByRole('button', { name: 'Remove Later' }));
		fireEvent.click(
			within(screen.getByRole('group', { name: 'Remove Later' })).getByRole('button', {
				name: 'Delete',
			}),
		);

		await waitFor(() => expect(backend.deleteRule).toHaveBeenCalledWith('en', 'ru', 'rule-1'));
		await waitFor(() => expect(screen.queryByText('Later')).toBeNull());
	});

	it('keeps the switch in the detail heading', async () => {
		const backend = createHarness();
		renderDetail(backend);

		fireEvent.click(
			await screen.findByRole('switch', { name: 'English interface built-in dictionary' }),
		);
		await waitFor(() => expect(backend.toggleSet).toHaveBeenCalledWith('builtin-en-ru', false));
	});
});
