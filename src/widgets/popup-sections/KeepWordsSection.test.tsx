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

	return { load, create, remove, toggle };
}

describe('KeepWordsSection', () => {
	afterEach(() => cleanup());

	it('creates a dictionary in the list and keeps its enabled switch there', async () => {
		const backend = harness();
		render(<KeepWordsSection {...backend} onSelect={vi.fn()} />);

		fireEvent.change(screen.getByLabelText('Dictionary name'), {
			target: { value: 'Product names' },
		});
		fireEvent.click(screen.getByRole('button', { name: /Create/ }));
		const dictionaryButton = await screen.findByText('Product names');
		expect(dictionaryButton.closest('button')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('switch', { name: 'Product names global dictionary' }));
		await waitFor(() => expect(backend.toggle).toHaveBeenCalledWith('keep-1', false));
	});

	it('selects a dictionary row and deletes a dictionary after confirmation', async () => {
		const backend = harness([dictionary({ words: [{ id: 'word-1', word: 'Glyphlet' }] })]);
		const onSelect = vi.fn();
		render(<KeepWordsSection {...backend} onSelect={onSelect} />);

		fireEvent.click((await screen.findByText('Names')).closest('button')!);
		expect(onSelect).toHaveBeenCalledWith('keep-1');

		fireEvent.click(screen.getByRole('button', { name: 'Delete Names' }));
		fireEvent.click(
			screen.getByRole('group', { name: 'Delete Names' }).querySelectorAll('button')[1]!,
		);
		await waitFor(() => expect(backend.remove).toHaveBeenCalledWith('keep-1'));
	});
});
