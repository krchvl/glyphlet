// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DictionarySection } from './DictionarySection';

describe('DictionarySection', () => {
	afterEach(() => cleanup());

	it('switches built-in dictionaries from the list', async () => {
		const toggleSet = vi.fn(async (_id: string, enabled: boolean) => ({
			sets: [
				{
					id: 'builtin-en-ru',
					name: 'English interface',
					version: '1',
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					entryCount: 2,
					enabled,
				},
			],
			state: {} as never,
		}));
		const loadRules = vi.fn(async () => ({
			sets: [
				{
					id: 'builtin-en-ru',
					name: 'English interface',
					version: '1',
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					entryCount: 2,
					enabled: true,
				},
			],
			words: [],
			rules: [],
			diagnostics: [],
			state: {} as never,
		}));
		const onSelectBuiltin = vi.fn();

		render(
			<DictionarySection
				currentPair={{ sourceLanguage: 'en', targetLanguage: 'ru' }}
				loadRules={loadRules}
				toggleSet={toggleSet}
				onSelectBuiltin={onSelectBuiltin}
			/>,
		);

		expect(await screen.findByText('English interface')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Add word' })).toBeNull();

		fireEvent.click(screen.getByRole('switch', { name: 'English interface built-in dictionary' }));
		await waitFor(() => expect(toggleSet).toHaveBeenCalledWith('builtin-en-ru', false));
	});

	it('calls onSelectBuiltin when clicking a dictionary row', async () => {
		const loadRules = vi.fn(async () => ({
			sets: [
				{
					id: 'builtin-en-ru',
					name: 'English interface',
					version: '1',
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					entryCount: 2,
					enabled: true,
				},
			],
			words: [],
			rules: [],
			diagnostics: [],
			state: {} as never,
		}));
		const onSelectBuiltin = vi.fn();

		render(
			<DictionarySection
				currentPair={{ sourceLanguage: 'en', targetLanguage: 'ru' }}
				loadRules={loadRules}
				onSelectBuiltin={onSelectBuiltin}
			/>,
		);

		fireEvent.click(await screen.findByText('English interface'));
		expect(onSelectBuiltin).toHaveBeenCalledWith('builtin-en-ru');
	});

	it('counts only the shipped words that are still applied', async () => {
		const loadRules = vi.fn(async () => ({
			sets: [
				{
					id: 'builtin-en-ru',
					name: 'English interface',
					version: '1',
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					entryCount: 2,
					enabled: true,
				},
			],
			words: [
				{
					setId: 'builtin-en-ru',
					source: 'Skip',
					target: 'Пропустить',
					overriddenBy: {
						id: 'rule-1',
						sourceLanguage: 'en',
						targetLanguage: 'ru',
						source: 'Skip',
						target: 'Пропустить',
						enabled: true,
						suppressed: true,
						dictionaryId: null,
						overridesBuiltin: true,
					},
				},
				{
					setId: 'builtin-en-ru',
					source: 'Close',
					target: 'Закрыть',
					overriddenBy: null,
				},
			],
			rules: [],
			diagnostics: [],
			state: {} as never,
		}));

		render(
			<DictionarySection
				currentPair={{ sourceLanguage: 'en', targetLanguage: 'ru' }}
				loadRules={loadRules}
				onSelectBuiltin={vi.fn()}
			/>,
		);

		expect(await screen.findByText('Built-in · EN → RU · 1 word')).toBeInTheDocument();
	});

	it('reloads the sets when the refresh token changes', async () => {
		const loadRules = vi.fn(async () => ({
			sets: [
				{
					id: 'builtin-en-ru',
					name: 'English interface',
					version: '1',
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					entryCount: 2,
					enabled: true,
				},
			],
			words: [],
			rules: [],
			diagnostics: [],
			state: {} as never,
		}));
		const onSelectBuiltin = vi.fn();
		const { rerender } = render(
			<DictionarySection
				currentPair={{ sourceLanguage: 'en', targetLanguage: 'ru' }}
				refreshToken={0}
				loadRules={loadRules}
				onSelectBuiltin={onSelectBuiltin}
			/>,
		);

		await waitFor(() => expect(loadRules).toHaveBeenCalledTimes(1));

		rerender(
			<DictionarySection
				currentPair={{ sourceLanguage: 'en', targetLanguage: 'ru' }}
				refreshToken={1}
				loadRules={loadRules}
				onSelectBuiltin={onSelectBuiltin}
			/>,
		);

		await waitFor(() => expect(loadRules).toHaveBeenCalledTimes(2));
	});
});
