// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UserDictionaryDetail } from './UserDictionaryDetail';
import type { UserDictionaryEntry } from '@/shared/messaging';

function dictionary(overrides: Partial<UserDictionaryEntry> = {}): UserDictionaryEntry {
	return {
		id: 'dict-1',
		name: 'Names',
		enabled: true,
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		words: [{ id: 'word-1', source: 'Glyphlet', target: 'Глифлет', enabled: true }],
		...overrides,
	};
}

function createHarness(initial: UserDictionaryEntry[] = [dictionary()]) {
	const dictionaries = initial.map((entry) => ({
		...entry,
		words: entry.words.map((word) => ({ ...word })),
	}));
	let nextId = 2;

	function current(id: string): UserDictionaryEntry {
		const entry = dictionaries.find((candidate) => candidate.id === id);

		if (entry === undefined) {
			throw new Error('missing dictionary');
		}

		return entry;
	}

	function copy(entry: UserDictionaryEntry): UserDictionaryEntry {
		return { ...entry, words: entry.words.map((word) => ({ ...word })) };
	}

	const load = vi.fn(async () => ({
		dictionaries: dictionaries.map(copy),
		state: {} as never,
	}));
	const toggle = vi.fn(async (id: string, enabled: boolean) => {
		const entry = current(id);
		entry.enabled = enabled;

		return { dictionary: copy(entry), state: {} as never };
	});
	const addWord = vi.fn(async (dictionaryId: string, source: string, target: string) => {
		const entry = current(dictionaryId);
		entry.words = [...entry.words, { id: `word-${nextId++}`, source, target, enabled: true }];

		return { dictionary: copy(entry), state: {} as never };
	});
	const updateWord = vi.fn(
		async (dictionaryId: string, id: string, source: string, target: string) => {
			const entry = current(dictionaryId);
			entry.words = entry.words.map((word) =>
				word.id === id ? { ...word, source, target } : word,
			);

			return { dictionary: copy(entry), state: {} as never };
		},
	);
	const removeWord = vi.fn(async (dictionaryId: string, id: string) => {
		const entry = current(dictionaryId);
		entry.words = entry.words.filter((word) => word.id !== id);

		return { dictionary: copy(entry), state: {} as never };
	});

	return { load, toggle, addWord, updateWord, removeWord };
}

function renderDetail(backend: ReturnType<typeof createHarness>) {
	render(
		<UserDictionaryDetail
			id="dict-1"
			load={backend.load}
			toggle={backend.toggle}
			addWord={backend.addWord}
			updateWord={backend.updateWord}
			removeWord={backend.removeWord}
		/>,
	);
}

describe('UserDictionaryDetail', () => {
	afterEach(() => cleanup());

	it('adds a word with its translation', async () => {
		const backend = createHarness();
		renderDetail(backend);

		expect(await screen.findByText('EN → RU · 1 word')).toBeInTheDocument();
		expect(screen.getByText('Glyphlet')).toBeInTheDocument();
		expect(screen.getByText('Глифлет')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Add word' }));
		const dialog = screen.getByRole('dialog', { name: 'Add word' });
		fireEvent.change(within(dialog).getByLabelText('Word'), {
			target: { value: 'Onboarding' },
		});
		fireEvent.change(within(dialog).getByLabelText('Translation'), {
			target: { value: 'Онбординг' },
		});
		fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

		await waitFor(() =>
			expect(backend.addWord).toHaveBeenCalledWith('dict-1', 'Onboarding', 'Онбординг'),
		);
		expect(await screen.findByText('Onboarding')).toBeInTheDocument();
		expect(screen.getByText('Онбординг')).toBeInTheDocument();
	});

	it('edits a word in the dialog and removes it on the first click', async () => {
		const backend = createHarness();
		renderDetail(backend);

		fireEvent.click(await screen.findByRole('button', { name: 'Edit Glyphlet' }));
		const dialog = screen.getByRole('dialog', { name: 'Edit word' });
		fireEvent.change(within(dialog).getByLabelText('Translation'), {
			target: { value: 'Глифлет-перевод' },
		});
		fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));

		await waitFor(() =>
			expect(backend.updateWord).toHaveBeenCalledWith(
				'dict-1',
				'word-1',
				'Glyphlet',
				'Глифлет-перевод',
			),
		);
		expect(await screen.findByText('Глифлет-перевод')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Remove Glyphlet' }));
		await waitFor(() => expect(backend.removeWord).toHaveBeenCalledWith('dict-1', 'word-1'));
		expect(await screen.findByText('No words in this dictionary yet.')).toBeInTheDocument();
	});

	it('toggles the dictionary switch', async () => {
		const backend = createHarness();
		renderDetail(backend);

		fireEvent.click(await screen.findByRole('switch', { name: 'Names dictionary' }));

		await waitFor(() => expect(backend.toggle).toHaveBeenCalledWith('dict-1', false));
	});
});
