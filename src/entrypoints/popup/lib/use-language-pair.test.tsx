// @vitest-environment jsdom
import { cleanup, renderHook, waitFor, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PopupBackend } from './backend';
import { useLanguagePair } from './use-language-pair';

const TARGET_LANGUAGE_STORAGE_KEY = 'translation:targetLanguage';

function createBackend(overrides: Partial<PopupBackend> = {}): PopupBackend {
	return {
		getLanguages: vi.fn(async () => ({
			languages: ['en', 'es', 'ru'],
			pairs: [
				{ sourceLanguage: 'en', targetLanguage: 'es' },
				{ sourceLanguage: 'ru', targetLanguage: 'en' },
			],
		})),
		startPage: vi.fn(),
		preparePage: vi.fn(),
		getPageState: vi.fn(),
		cancelPage: vi.fn(),
		restorePage: vi.fn(),
		downloadModel: vi.fn(),
		onModelDownloadCompleted: () => () => {},
		onModelDownloadFailed: () => () => {},
		destroy: vi.fn(),
		...overrides,
	} as PopupBackend;
}

describe('useLanguagePair', () => {
	beforeEach(async () => {
		await browser.storage.local.clear();
	});

	afterEach(() => {
		cleanup();
	});

	it('loads the executable pairs and the stored target language', async () => {
		await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: 'es' });
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.languagePairs).toHaveLength(2));

		expect(result.current.targetLanguage).toBe('es');
		expect(result.current.sourceLanguage).toBe('auto');
	});

	it('persists the target language when it changes', async () => {
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.languagePairs).toHaveLength(2));

		act(() => result.current.setTargetLanguage('ru'));

		await waitFor(async () => {
			const stored = await browser.storage.local.get(TARGET_LANGUAGE_STORAGE_KEY);

			expect(stored[TARGET_LANGUAGE_STORAGE_KEY]).toBe('ru');
		});
	});

	it('swaps an explicit source language with the target and persists it', async () => {
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.languagePairs).toHaveLength(2));

		act(() => result.current.setSourceLanguage('ru'));
		act(() => result.current.setTargetLanguage('en'));
		act(() => result.current.swapLanguages());

		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('ru');

		const stored = await browser.storage.local.get(TARGET_LANGUAGE_STORAGE_KEY);
		expect(stored[TARGET_LANGUAGE_STORAGE_KEY]).toBe('ru');
	});

	it('does not swap the auto source', async () => {
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.languagePairs).toHaveLength(2));

		act(() => result.current.setTargetLanguage('es'));
		act(() => result.current.swapLanguages());

		expect(result.current.sourceLanguage).toBe('auto');
		expect(result.current.targetLanguage).toBe('es');
	});
});
