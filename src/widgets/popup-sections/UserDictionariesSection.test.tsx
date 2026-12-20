// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { UserDictionariesSection } from './UserDictionariesSection';
import type { UserDictionaryEntry } from '@/shared/messaging';
import type { DefaultLanguages } from '@/shared/settings';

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

const LANGUAGE_OPTIONS = [
	{ value: 'de', label: 'German' },
	{ value: 'en', label: 'English' },
	{ value: 'ru', label: 'Russian' },
];

function dictionary(overrides: Partial<UserDictionaryEntry> = {}): UserDictionaryEntry {
	return {
		id: 'dict-1',
		name: 'Names',
		enabled: true,
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		words: [],
		...overrides,
	};
}

function harness(initial: UserDictionaryEntry[] = []) {
	let current = initial;
	const load = vi.fn(async () => ({ dictionaries: current, state: {} as never }));
	const create = vi.fn(async (name: string, sourceLanguage: string, targetLanguage: string) => {
		const created = dictionary({
			id: `dict-${current.length + 1}`,
			name,
			sourceLanguage,
			targetLanguage,
		});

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

function renderSection(
	backend: ReturnType<typeof harness>,
	onSelect: (id: string) => void = vi.fn(),
	defaults: DefaultLanguages = { sourceLanguage: null, targetLanguage: null },
) {
	render(
		<UserDictionariesSection
			languageOptions={LANGUAGE_OPTIONS}
			defaults={defaults}
			{...backend}
			onSelect={onSelect}
		/>,
	);
}

async function pickLanguage(dialogLabel: string, optionLabel: string) {
	const user = userEvent.setup();
	const dialog = screen.getByRole('dialog', { name: dialogLabel });

	await user.click(within(dialog).getByRole('option', { name: optionLabel }));
}

describe('UserDictionariesSection', () => {
	afterEach(() => cleanup());

	it('creates a dictionary for the pair chosen in the form', async () => {
		const backend = harness();
		renderSection(backend);

		fireEvent.click(screen.getByRole('button', { name: 'Create dictionary' }));
		const dialog = screen.getByRole('dialog', { name: 'Create dictionary' });

		fireEvent.click(within(dialog).getByRole('button', { name: 'Source language' }));
		await pickLanguage('Choose dictionary source language', 'English');

		fireEvent.click(within(dialog).getByRole('button', { name: 'Target language' }));
		await pickLanguage('Choose dictionary target language', 'Russian');

		fireEvent.change(within(dialog).getByLabelText('Dictionary name'), {
			target: { value: 'Product names' },
		});
		fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

		const dictionaryButton = await screen.findByText('Product names');

		expect(dictionaryButton.closest('button')).toBeInTheDocument();
		expect(backend.create).toHaveBeenCalledWith('Product names', 'en', 'ru');
		expect(screen.getByText('EN → RU · 0 words')).toBeInTheDocument();

		fireEvent.click(screen.getByRole('switch', { name: 'Product names dictionary' }));
		await waitFor(() => expect(backend.toggle).toHaveBeenCalledWith('dict-1', false));
	});

	it('presets the default target language in the create dialog', async () => {
		const backend = harness();
		renderSection(backend, vi.fn(), { sourceLanguage: 'en', targetLanguage: 'ru' });

		fireEvent.click(screen.getByRole('button', { name: 'Create dictionary' }));
		const dialog = screen.getByRole('dialog', { name: 'Create dictionary' });

		expect(within(dialog).getByRole('button', { name: 'English' })).toBeInTheDocument();
		expect(within(dialog).getByRole('button', { name: 'Russian' })).toBeInTheDocument();

		fireEvent.change(within(dialog).getByLabelText('Dictionary name'), {
			target: { value: 'Terms' },
		});
		fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }));

		await screen.findByText('Terms');

		expect(backend.create).toHaveBeenCalledWith('Terms', 'en', 'ru');
	});

	it('lists dictionaries of every pair and selects a row', async () => {
		const backend = harness([
			dictionary(),
			dictionary({
				id: 'dict-2',
				name: 'German names',
				sourceLanguage: 'de',
				targetLanguage: 'en',
				words: [{ id: 'word-1', source: 'Glyphlet', target: 'Glyphlet', enabled: true }],
			}),
		]);
		const onSelect = vi.fn();
		renderSection(backend, onSelect);

		expect(await screen.findByText('EN → RU · 0 words')).toBeInTheDocument();
		expect(screen.getByText('DE → EN · 1 word')).toBeInTheDocument();

		fireEvent.click(screen.getByText('German names').closest('button')!);
		expect(onSelect).toHaveBeenCalledWith('dict-2');
	});

	it('deletes a dictionary on the first click', async () => {
		const backend = harness([dictionary()]);
		renderSection(backend);

		fireEvent.click(await screen.findByRole('button', { name: 'Delete Names' }));
		await waitFor(() => expect(backend.remove).toHaveBeenCalledWith('dict-1'));
		expect(screen.queryByText('Names')).toBeNull();
	});

	it('reloads the list when the refresh token changes', async () => {
		const backend = harness([dictionary()]);
		const onSelect = vi.fn();
		const { rerender } = render(
			<UserDictionariesSection
				languageOptions={LANGUAGE_OPTIONS}
				defaults={{ sourceLanguage: null, targetLanguage: null }}
				refreshToken={0}
				{...backend}
				onSelect={onSelect}
			/>,
		);

		await waitFor(() => expect(backend.load).toHaveBeenCalledTimes(1));

		rerender(
			<UserDictionariesSection
				languageOptions={LANGUAGE_OPTIONS}
				defaults={{ sourceLanguage: null, targetLanguage: null }}
				refreshToken={1}
				{...backend}
				onSelect={onSelect}
			/>,
		);

		await waitFor(() => expect(backend.load).toHaveBeenCalledTimes(2));
	});
});
