// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GlobalDictionaryDetail } from './GlobalDictionaryDetail';
import type { KeepDictionaryEntry } from '@/shared/messaging';

function dictionary(overrides: Partial<KeepDictionaryEntry> = {}): KeepDictionaryEntry {
	return {
		id: 'keep-1',
		name: 'Names',
		enabled: true,
		words: [{ id: 'word-1', word: 'Glyphlet' }],
		...overrides,
	};
}

function createHarness(initial = dictionary()) {
	let current = initial;

	const load = vi.fn(async () => ({ dictionaries: [current], state: {} as never }));
	const toggle = vi.fn(async (id: string, enabled: boolean) => {
		current = { ...current, id, enabled };
		return { dictionary: current, state: {} as never };
	});
	const addWord = vi.fn(async (dictionaryId: string, word: string) => {
		current = {
			...current,
			id: dictionaryId,
			words: [...current.words, { id: `word-${current.words.length + 1}`, word }],
		};
		return { dictionary: current, state: {} as never };
	});
	const updateWord = vi.fn(async (dictionaryId: string, id: string, word: string) => {
		current = {
			...current,
			id: dictionaryId,
			words: current.words.map((entry) => (entry.id === id ? { ...entry, word } : entry)),
		};
		return { dictionary: current, state: {} as never };
	});
	const removeWord = vi.fn(async (dictionaryId: string, id: string) => {
		current = {
			...current,
			id: dictionaryId,
			words: current.words.filter((entry) => entry.id !== id),
		};
		return { dictionary: current, state: {} as never };
	});

	return { load, toggle, addWord, updateWord, removeWord };
}

function renderDetail(backend: ReturnType<typeof createHarness>) {
	render(
		<GlobalDictionaryDetail
			id="keep-1"
			load={backend.load}
			toggle={backend.toggle}
			addWord={backend.addWord}
			updateWord={backend.updateWord}
			removeWord={backend.removeWord}
		/>,
	);
}

describe('GlobalDictionaryDetail', () => {
	afterEach(() => cleanup());

	it('adds, edits, and removes words in the opened dictionary', async () => {
		const backend = createHarness();
		renderDetail(backend);

		expect(await screen.findByText('Glyphlet')).toBeInTheDocument();

		fireEvent.change(screen.getByLabelText('New word'), { target: { value: 'Browser' } });
		fireEvent.click(screen.getByRole('button', { name: /Add/ }));
		expect(await screen.findByText('Browser')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('button', { name: 'Edit Glyphlet' }));
		const dialog = screen.getByRole('dialog', { name: 'Edit word' });
		fireEvent.change(within(dialog).getByLabelText('Word'), {
			target: { value: 'Glyphlet App' },
		});
		fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
		expect(await screen.findByText('Glyphlet App')).toBeInTheDocument();
		expect(backend.updateWord).toHaveBeenCalledWith('keep-1', 'word-1', 'Glyphlet App');

		fireEvent.click(screen.getByRole('button', { name: 'Remove Browser' }));
		await waitFor(() => expect(backend.removeWord).toHaveBeenCalledWith('keep-1', 'word-2'));
	});

	it('keeps the dictionary switch in the detail heading', async () => {
		const backend = createHarness();
		renderDetail(backend);

		fireEvent.click(await screen.findByRole('switch', { name: 'Names global dictionary' }));
		await waitFor(() => expect(backend.toggle).toHaveBeenCalledWith('keep-1', false));
	});
});
