// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PopupBackend } from './backend';
import {
	LAST_TEXT_RESULT_STORAGE_KEY,
	SOURCE_LANGUAGE_STORAGE_KEY,
	SOURCE_TEXT_STORAGE_KEY,
	TARGET_LANGUAGE_STORAGE_KEY,
} from './preferences';
import { usePopupSession } from './use-popup-session';

const PAIRS = [
	{ sourceLanguage: 'de', targetLanguage: 'en' },
	{ sourceLanguage: 'en', targetLanguage: 'de' },
	{ sourceLanguage: 'en', targetLanguage: 'es' },
	{ sourceLanguage: 'en', targetLanguage: 'ru' },
	{ sourceLanguage: 'ru', targetLanguage: 'en' },
];

type StatusListener = Parameters<PopupBackend['onModelStatusChanged']>[0];

function createBackend(overrides: Partial<PopupBackend> = {}) {
	const statusListeners = new Set<StatusListener>();
	const backend: PopupBackend = {
		getLanguages: vi.fn(async () => ({ languages: ['de', 'en', 'es', 'ru'], pairs: PAIRS })),
		getPairStatuses: vi.fn(async () => ({
			statuses: [
				{ sourceLanguage: 'en', targetLanguage: 'es', ready: true, status: 'installed' as const },
				{
					sourceLanguage: 'ru',
					targetLanguage: 'en',
					ready: false,
					status: 'not_installed' as const,
				},
			],
		})),
		onModelStatusChanged: (listener) => {
			statusListeners.add(listener);

			return () => {
				statusListeners.delete(listener);
			};
		},
		translateText: vi.fn(),
		cancelText: vi.fn(),
		checkModel: vi.fn(),
		getOperationStatus: vi.fn(),
		startPage: vi.fn(),
		preparePage: vi.fn(),
		getPageState: vi.fn(),
		cancelPage: vi.fn(),
		restorePage: vi.fn(),
		downloadModel: vi.fn(),
		deletePair: vi.fn(async () => ({ deletedModelIds: [], keptModelIds: [], failedModelIds: [] })),
		cancelPairDownload: vi.fn(async () => ({ cancelledModelIds: [] })),
		onModelDownloadCompleted: () => () => {},
		onModelDownloadFailed: () => () => {},
		destroy: vi.fn(),
		...overrides,
	};

	return { backend, statusListeners };
}

async function renderSession(backend: PopupBackend) {
	const rendered = renderHook(() => usePopupSession(backend));

	await waitFor(() => expect(rendered.result.current.hydrated).toBe(true));

	return rendered;
}

afterEach(async () => {
	cleanup();
	await browser.storage.local.clear();
});

describe('usePopupSession', () => {
	it('hydrates the default pair without writing defaults to storage', async () => {
		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		expect(result.current.sourceLanguage).toBe('ru');
		expect(result.current.targetLanguage).toBe('en');
		expect(result.current.canSwap).toBe(true);

		const stored = await browser.storage.local.get(null);
		expect(stored).toEqual({});
	});

	it('clamps a stored pair that is no longer executable', async () => {
		await browser.storage.local.set({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'fr',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'en',
		});

		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('de');
	});

	it('swaps the pair only when the reverse pair is executable', async () => {
		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		act(() => {
			expect(result.current.swapLanguages()).toBe(true);
		});

		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('ru');

		act(() => {
			result.current.setTargetLanguage('es');
		});

		expect(result.current.canSwap).toBe(false);
		expect(result.current.swapLanguages()).toBe(false);
		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('es');
	});

	it('resolves the target to an available pair when the source changes', async () => {
		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		act(() => {
			result.current.setSourceLanguage('de');
		});

		expect(result.current.sourceLanguage).toBe('de');
		expect(result.current.targetLanguage).toBe('en');
	});

	it('loads pair statuses and refreshes them on model status changes', async () => {
		const { backend, statusListeners } = createBackend();

		const { result } = await renderSession(backend);

		expect(result.current.pairStatuses).toEqual({
			'en>es': { sourceLanguage: 'en', targetLanguage: 'es', ready: true, status: 'installed' },
			'ru>en': {
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				ready: false,
				status: 'not_installed',
			},
		});

		vi.mocked(backend.getPairStatuses).mockResolvedValue({
			statuses: [
				{ sourceLanguage: 'en', targetLanguage: 'es', ready: false, status: 'not_installed' },
			],
		});

		await act(async () => {
			for (const listener of [...statusListeners]) {
				listener({ modelId: 'en-es', status: 'not_installed' });
			}
		});

		await waitFor(() => {
			expect(result.current.pairStatuses).toEqual({
				'en>es': {
					sourceLanguage: 'en',
					targetLanguage: 'es',
					ready: false,
					status: 'not_installed',
				},
			});
		});
	});

	it('persists the source text and clears it immediately on empty input', async () => {
		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		act(() => {
			result.current.setSourceText('Привет');
		});

		expect(result.current.sourceText).toBe('Привет');

		await waitFor(async () => {
			const stored = await browser.storage.local.get(SOURCE_TEXT_STORAGE_KEY);
			expect(stored[SOURCE_TEXT_STORAGE_KEY]).toBe('Привет');
		});

		act(() => {
			result.current.setSourceText('');
		});

		await waitFor(async () => {
			const stored = await browser.storage.local.get(SOURCE_TEXT_STORAGE_KEY);
			expect(stored[SOURCE_TEXT_STORAGE_KEY]).toBe('');
		});

		const results = await browser.storage.local.get(LAST_TEXT_RESULT_STORAGE_KEY);
		expect(results[LAST_TEXT_RESULT_STORAGE_KEY]).toBeUndefined();
	});

	it('clearTypedText cancels the pending save so the cleared text never lands in storage', async () => {
		const { backend } = createBackend();
		const { result } = await renderSession(backend);

		act(() => {
			result.current.setSourceText('SECRET');
		});

		act(() => {
			result.current.clearTypedText();
		});

		expect(result.current.sourceText).toBe('');

		await new Promise((resolve) => setTimeout(resolve, 400));

		const stored = await browser.storage.local.get([
			SOURCE_TEXT_STORAGE_KEY,
			LAST_TEXT_RESULT_STORAGE_KEY,
		]);

		expect(stored[SOURCE_TEXT_STORAGE_KEY]).toBeUndefined();
		expect(stored[LAST_TEXT_RESULT_STORAGE_KEY]).toBeUndefined();
	});
});
