// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DictionarySection } from './DictionarySection';

describe('DictionarySection', () => {
	afterEach(() => cleanup());

	it('keeps built-in dictionary switches and removes phrase creation controls', async () => {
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
			rules: [],
			diagnostics: [],
			state: {} as never,
		}));

		render(
			<DictionarySection
				currentPair={{ sourceLanguage: 'en', targetLanguage: 'ru' }}
				loadRules={loadRules}
				toggleSet={toggleSet}
			/>,
		);

		expect(await screen.findByText('English interface')).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Add phrase' })).toBeNull();
		fireEvent.click(screen.getByRole('switch', { name: 'English interface built-in dictionary' }));
		await waitFor(() => expect(toggleSet).toHaveBeenCalledWith('builtin-en-ru', false));
	});
});
