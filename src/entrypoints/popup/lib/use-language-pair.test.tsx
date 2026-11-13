// @vitest-environment jsdom
import { cleanup, renderHook, waitFor, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PopupBackend } from './backend';
import { useLanguagePair } from './use-language-pair';

import { SOURCE_LANGUAGE_STORAGE_KEY, TARGET_LANGUAGE_STORAGE_KEY } from './preferences';

function createBackend(overrides: Partial<PopupBackend> = {}): PopupBackend {
	return {
		getLanguages: vi.fn(async () => ({
			languages: ['en', 'es', 'ru'],
			pairs: [
				{ sourceLanguage: 'en', targetLanguage: 'es' },
				{ sourceLanguage: 'ru', targetLanguage: 'en' },
				{ sourceLanguage: 'en', targetLanguage: 'ru' },
			],
		})),
		startPage: vi.fn(),
		translateText: vi.fn(),
		cancelText: vi.fn(),
		checkModel: vi.fn(),
		getOperationStatus: vi.fn(),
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

	it('loads the executable pairs and the stored language pair', async () => {
		await browser.storage.local.set({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'ru',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'en',
		});
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.hydrated).toBe(true));

		expect(result.current.sourceLanguage).toBe('ru');
		expect(result.current.targetLanguage).toBe('en');
		expect(result.current.canSwap).toBe(true);
	});

	it('defaults to ru -> en without writing the defaults during hydration', async () => {
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.hydrated).toBe(true));

		expect(result.current.sourceLanguage).toBe('ru');
		expect(result.current.targetLanguage).toBe('en');
		expect(await browser.storage.local.get(null)).toEqual({});
	});

	it('persists both languages atomically when the target changes', async () => {
		await browser.storage.local.set({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'en',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'es',
		});
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.hydrated).toBe(true));

		act(() => result.current.setTargetLanguage('ru'));

		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('ru');

		await waitFor(async () => {
			const stored = await browser.storage.local.get(null);

			expect(stored).toEqual({
				[SOURCE_LANGUAGE_STORAGE_KEY]: 'en',
				[TARGET_LANGUAGE_STORAGE_KEY]: 'ru',
			});
		});
	});

	it('swaps both languages atomically when the reverse pair exists', async () => {
		await browser.storage.local.set({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'ru',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'en',
		});
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.hydrated).toBe(true));

		act(() => {
			expect(result.current.swapLanguages()).toBe(true);
		});

		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('ru');

		const stored = await browser.storage.local.get(null);
		expect(stored).toEqual({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'en',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'ru',
		});
	});

	it('refuses to swap when the reverse pair is not executable', async () => {
		await browser.storage.local.set({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'ru',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'en',
		});
		const backend = createBackend({
			getLanguages: vi.fn(async () => ({
				languages: ['en', 'ru'],
				pairs: [{ sourceLanguage: 'ru', targetLanguage: 'en' }],
			})),
		});
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.hydrated).toBe(true));

		act(() => {
			expect(result.current.swapLanguages()).toBe(false);
		});

		expect(result.current.sourceLanguage).toBe('ru');
		expect(result.current.targetLanguage).toBe('en');
	});

	it('clamps an unavailable stored pair to an executable one', async () => {
		await browser.storage.local.set({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'zz',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'zz',
		});
		const backend = createBackend();
		const { result } = renderHook(() => useLanguagePair(backend));

		await waitFor(() => expect(result.current.hydrated).toBe(true));

		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('ru');
	});
});
