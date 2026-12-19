// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { KeepWordsSection } from './KeepWordsSection';
import type { KeepDictionaryEntry } from '@/shared/messaging';

function dictionary(overrides: Partial<KeepDictionaryEntry> = {}): KeepDictionaryEntry {
	return { id: 'keep-1', name: 'Names', enabled: true, words: [], ...overrides };
}

function harness(initial: KeepDictionaryEntry[] = []) {
	let current = initial;
	const load = vi.fn(async () => ({ dictionaries: current, state: {} as never }));
	const create = vi.fn(async (name: string) => {
		const created = dictionary({ id: `keep-${current.length + 1}`, name });
		current = [...current, created];
		return { dictionary: created, state: {} as never };
	});
	const remove = vi.fn(async (id: string) => {
		current = current.filter((entry) => entry.id !== id);
		return { deleted: true, state: {} as never };
	});
	const toggle = vi.fn(async (id: string, enabled: boolean) => {
		const updated = current.find((entry) => entry.id === id)!;
		const result = { ...updated, enabled };
		current = current.map((entry) => (entry.id === id ? result : entry));
		return { dictionary: result, state: {} as never };
	});
	const addWord = vi.fn(async (dictionaryId: string, word: string) => {
		const updated = current.find((entry) => entry.id === dictionaryId)!;
		const result = {
			...updated,
			words: [...updated.words, { id: `word-${updated.words.length + 1}`, word }],
		};
		current = current.map((entry) => (entry.id === dictionaryId ? result : entry));
		return { dictionary: result, state: {} as never };
	});
	const updateWord = vi.fn(async (dictionaryId: string, id: string, word: string) => {
		const updated = current.find((entry) => entry.id === dictionaryId)!;
		const result = {
			...updated,
			words: updated.words.map((entry) => (entry.id === id ? { ...entry, word } : entry)),
		};
		current = current.map((entry) => (entry.id === dictionaryId ? result : entry));
		return { dictionary: result, state: {} as never };
	});
	const removeWord = vi.fn(async (dictionaryId: string, id: string) => {
		const updated = current.find((entry) => entry.id === dictionaryId)!;
		const result = { ...updated, words: updated.words.filter((word) => word.id !== id) };
		current = current.map((entry) => (entry.id === dictionaryId ? result : entry));
		return { dictionary: result, state: {} as never };
	});

	return { load, create, remove, toggle, addWord, updateWord, removeWord };
}

describe('KeepWordsSection', () => {
	afterEach(() => cleanup());

	it('opens a dictionary before showing its words and supports add, edit, and remove', async () => {
		const backend = harness([dictionary({ words: [{ id: 'word-1', word: 'Glyphlet' }] })]);
		render(<KeepWordsSection {...backend} />);

		fireEvent.click((await screen.findByText('Names')).closest('button')!);
		fireEvent.change(screen.getByLabelText('New word'), { target: { value: 'Browser' } });
		fireEvent.click(screen.getByRole('button', { name: /Add/ }));
		await screen.findByText('Browser');

		fireEvent.click(screen.getByRole('button', { name: 'Edit Glyphlet' }));
		fireEvent.change(screen.getByLabelText('Edit Glyphlet'), { target: { value: 'Glyphlet App' } });
		fireEvent.click(screen.getByRole('button', { name: 'Save' }));
		await screen.findByText('Glyphlet App');
		expect(backend.updateWord).toHaveBeenCalledWith('keep-1', 'word-1', 'Glyphlet App');

		fireEvent.click(screen.getByRole('button', { name: 'Remove Browser' }));
		await waitFor(() => expect(backend.removeWord).toHaveBeenCalledWith('keep-1', 'word-2'));
	});

	it('creates a dictionary in the list and keeps its enabled switch there', async () => {
		const backend = harness();
		render(<KeepWordsSection {...backend} />);

		fireEvent.change(screen.getByLabelText('Dictionary name'), {
			target: { value: 'Product names' },
		});
		fireEvent.click(screen.getByRole('button', { name: /Create/ }));
		const dictionaryButton = await screen.findByText('Product names');
		expect(dictionaryButton.closest('button')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('switch', { name: 'Product names global dictionary' }));
		await waitFor(() => expect(backend.toggle).toHaveBeenCalledWith('keep-1', false));
	});
});
