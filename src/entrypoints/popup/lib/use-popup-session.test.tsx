// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CatalogPairStatusesResult } from '@/shared/messaging';
import type { PopupBackend } from './backend';
import {
	LAST_TEXT_RESULT_STORAGE_KEY,
	SOURCE_LANGUAGE_STORAGE_KEY,
	SOURCE_TEXT_STORAGE_KEY,
	TARGET_LANGUAGE_STORAGE_KEY,
} from './preferences';
import { createDictionaryRuleBackendStub, dictionaryState } from './testing';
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
				{
					sourceLanguage: 'en',
					targetLanguage: 'es',
					ready: true,
					status: 'installed' as const,
					modelIds: ['en-es'],
				},
				{
					sourceLanguage: 'ru',
					targetLanguage: 'en',
					ready: false,
					status: 'not_installed' as const,
					modelIds: [],
				},
			],
		})),
		getDictionaryState: vi.fn(async () => dictionaryState()),
		...createDictionaryRuleBackendStub(),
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
		getPageControl: async () => ({ tabId: null, control: null }),
		getElementRules: vi.fn(async (origin: string) => ({ origin, rules: [] })),
		getElementRuleSites: vi.fn(async () => ({ sites: [] })),
		saveElementRule: vi.fn(async (origin: string, selector: string, label: string) => ({
			origin,
			rule: { id: 'rule', selector, label, enabled: true, createdAt: 0 },
			rules: [],
		})),
		toggleElementRule: vi.fn(async (origin: string) => ({ origin, rules: [] })),
		removeElementRule: vi.fn(async (origin: string) => ({ origin, rules: [] })),
		startElementPicker: vi.fn(async () => ({ started: true })),
		previewElementRule: vi.fn(async () => ({ previewing: true })),

		controlPage: async () => ({ tabId: null, control: null }),
		downloadModel: vi.fn(),
		getModelInfo: vi.fn(),
		deletePair: vi.fn(async () => ({
			deletedModelIds: [],
			keptModelIds: [],
			failedModelIds: [],
			affectedPairs: [],
		})),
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

	it('starts from the Defaults when no language was ever selected', async () => {
		await browser.storage.local.set({
			'settings:defaultSourceLanguage': 'en',
			'settings:defaultTargetLanguage': 'es',
		});
		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		expect(result.current.sourceLanguage).toBe('en');
		expect(result.current.targetLanguage).toBe('es');

		const stored = await browser.storage.local.get([
			SOURCE_LANGUAGE_STORAGE_KEY,
			TARGET_LANGUAGE_STORAGE_KEY,
		]);
		expect(stored).toEqual({});
	});

	it('keeps the last selected pair over the Defaults', async () => {
		await browser.storage.local.set({
			'settings:defaultSourceLanguage': 'de',
			'settings:defaultTargetLanguage': 'es',
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'ru',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'en',
		});
		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		expect(result.current.sourceLanguage).toBe('ru');
		expect(result.current.targetLanguage).toBe('en');
	});

	it('preserves the dictionary fingerprint of the restored translation', async () => {
		await browser.storage.local.set({
			[SOURCE_LANGUAGE_STORAGE_KEY]: 'en',
			[TARGET_LANGUAGE_STORAGE_KEY]: 'es',
			[SOURCE_TEXT_STORAGE_KEY]: 'Hello',
			[LAST_TEXT_RESULT_STORAGE_KEY]: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sourceText: 'Hello',
				translatedText: 'Hola',
				dictionaryFingerprint: 'saved-dictionary-version',
			},
		});
		const { backend } = createBackend();

		const { result } = await renderSession(backend);

		expect(result.current.savedResult).toMatchObject({
			translatedText: 'Hola',
			dictionaryFingerprint: 'saved-dictionary-version',
		});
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
			'en>es': {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				ready: true,
				status: 'installed',
				modelIds: ['en-es'],
			},
			'ru>en': {
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				ready: false,
				status: 'not_installed',
				modelIds: [],
			},
		});

		vi.mocked(backend.getPairStatuses).mockResolvedValue({
			statuses: [
				{
					sourceLanguage: 'en',
					targetLanguage: 'es',
					ready: false,
					status: 'not_installed',
					modelIds: [],
				},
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
					modelIds: [],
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

	it('applies only the latest pair-status response when an older one settles last', async () => {
		let releaseSecond: (
			value: Awaited<ReturnType<PopupBackend['getPairStatuses']>>,
		) => void = () => {};
		const secondGate = new Promise((resolve) => {
			releaseSecond = resolve;
		});
		let callCount = 0;

		const { backend } = createBackend({
			getPairStatuses: vi.fn(async (): Promise<CatalogPairStatusesResult> => {
				callCount += 1;

				if (callCount === 2) {
					return secondGate as unknown as CatalogPairStatusesResult;
				}

				return {
					statuses: [
						{
							sourceLanguage: 'en',
							targetLanguage: 'es',
							ready: true,
							status: 'installed' as const,
							modelIds: ['en-es'],
						},
					],
				};
			}),
		});

		const rendered = renderHook(() => usePopupSession(backend));
		await waitFor(() => expect(rendered.result.current.hydrated).toBe(true));

		const stale = rendered.result.current.refreshPairStatuses();
		const fresh = rendered.result.current.refreshPairStatuses();

		await act(async () => {
			releaseSecond({
				statuses: [
					{
						sourceLanguage: 'ru',
						targetLanguage: 'en',
						ready: true,
						status: 'installed' as const,
						modelIds: ['ru-en'],
					},
				],
			});
			await stale;
			await fresh;
		});

		expect(rendered.result.current.pairStatuses['ru>en']).toBeUndefined();
		expect(rendered.result.current.pairStatuses['en>es']).toBeDefined();
	});

	it('retries a failed hydration and reports the failure when the retry fails too', async () => {
		vi.useFakeTimers();

		let attempts = 0;
		const { backend } = createBackend({
			getLanguages: vi.fn(async () => {
				attempts += 1;
				throw new Error('The background is unavailable.');
			}),
		});

		const rendered = renderHook(() => usePopupSession(backend));

		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});

		expect(rendered.result.current.hydrated).toBe(false);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(400);
		});

		expect(attempts).toBe(2);
		expect(rendered.result.current.hydrated).toBe(true);
		expect(rendered.result.current.hydrationError).toBe(true);

		vi.useRealTimers();
	});

	it('recovers when a manual retry succeeds after a failed hydration', async () => {
		vi.useFakeTimers();

		let attempts = 0;
		const { backend } = createBackend({
			getLanguages: vi.fn(async () => {
				attempts += 1;

				if (attempts < 3) {
					throw new Error('The background is unavailable.');
				}

				return { languages: ['de', 'en', 'es', 'ru'], pairs: PAIRS };
			}),
		});

		const rendered = renderHook(() => usePopupSession(backend));

		await act(async () => {
			await vi.advanceTimersByTimeAsync(400);
		});

		expect(rendered.result.current.hydrationError).toBe(true);

		await act(async () => {
			rendered.result.current.retryHydration();
			await vi.advanceTimersByTimeAsync(0);
		});

		expect(rendered.result.current.hydrationError).toBe(false);
		expect(rendered.result.current.hydrated).toBe(true);
		expect(rendered.result.current.languages).toContain('ru');

		vi.useRealTimers();
	});
});
