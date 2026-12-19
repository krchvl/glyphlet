// @vitest-environment jsdom
import { cleanup, renderHook, waitFor, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

import type { PopupBackend } from './backend';
import { createDictionaryRuleBackendStub, dictionaryState } from './testing';
import { usePageTranslation } from './use-page-translation';

import type { PageStateSnapshot, PageTranslationState, PageModelStatus } from '@/shared/messaging';

const TARGET_LANGUAGE_STORAGE_KEY = 'translation:targetLanguage';

type DownloadListener = (payload: { operationId: string; modelId: string }) => void;

function createSnapshot(
	state: PageTranslationState,
	overrides: Partial<PageStateSnapshot> = {},
): PageStateSnapshot {
	return {
		state,
		sourceLanguage: 'en',
		targetLanguage: 'es',
		counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
		hasAppliedContent: state === 'translated' || state === 'partially_translated',
		hasRestorationConflicts: false,
		error: null,
		...overrides,
	};
}

function createBackend(overrides: Partial<PopupBackend> = {}) {
	const completedListeners = new Set<DownloadListener>();
	const failedListeners = new Set<DownloadListener>();

	const backend: PopupBackend = {
		getLanguages: vi.fn(async () => ({
			languages: ['en', 'es'],
			pairs: [{ sourceLanguage: 'en', targetLanguage: 'es' }],
		})),
		getPairStatuses: vi.fn(async () => ({ statuses: [] })),
		getDictionaryState: vi.fn(async () => dictionaryState()),
		...createDictionaryRuleBackendStub(),
		onModelStatusChanged: () => () => {},

		translateText: vi.fn(async () => ({
			translatedText: 'Hola',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: ['en-es'] },
		})),
		cancelText: vi.fn(async () => ({ cancelled: true })),
		checkModel: vi.fn(async (modelId: string) => ({
			modelId,
			available: true,
			status: 'installed' as const,
		})),
		getOperationStatus: vi.fn(async (operationId: string) => ({
			operationId,
			modelId: 'en-es',
			status: 'downloading' as const,
			downloadedBytes: 0,
		})),
		startPage: vi.fn(async () => ({
			started: true,
			state: createSnapshot('translating'),
			tabId: 7,
		})),
		preparePage: vi.fn(async () => ({ sourceLanguage: 'en', tabId: 7 })),
		getPageControl: async () => ({ tabId: null, control: null }),
		controlPage: async () => ({ tabId: null, control: null }),
		getPageState: vi.fn(async () => ({ state: createSnapshot('idle'), tabId: 7 })),
		cancelPage: vi.fn(async () => ({ stopped: true, tabId: 7 })),
		restorePage: vi.fn(async () => ({ restored: true, tabId: 7 })),
		downloadModel: vi.fn(async (modelId: string) => ({
			operationId: `op-${modelId}`,
			status: 'accepted' as const,
		})),
		getModelInfo: vi.fn(),
		deletePair: vi.fn(async () => ({
			deletedModelIds: [],
			keptModelIds: [],
			failedModelIds: [],
			affectedPairs: [],
		})),
		cancelPairDownload: vi.fn(async () => ({ cancelledModelIds: [] })),
		onModelDownloadCompleted: (listener) => {
			completedListeners.add(listener);

			return () => completedListeners.delete(listener);
		},
		onModelDownloadFailed: (listener) => {
			failedListeners.add(listener);

			return () => failedListeners.delete(listener);
		},
		destroy: vi.fn(),
		...overrides,
	};

	return {
		backend,
		emitCompleted(payload: { operationId: string; modelId: string }) {
			for (const listener of completedListeners) {
				listener(payload);
			}
		},
		emitFailed(payload: { operationId: string; modelId: string }) {
			for (const listener of failedListeners) {
				listener(payload);
			}
		},
	};
}

function createMissingModels(modelId: string, status: PageModelStatus['status']) {
	return [{ modelId, status }];
}

describe('usePageTranslation', () => {
	beforeEach(async () => {
		await browser.storage.local.clear();
	});

	afterEach(() => {
		cleanup();
	});

	it('loads the executable pairs, the stored target language, and the page state', async () => {
		await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: 'es' });
		const { backend } = createBackend();
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.loading).toBe(false));

		expect(result.current.languagePairs).toEqual([{ sourceLanguage: 'en', targetLanguage: 'es' }]);
		expect(result.current.targetLanguage).toBe('es');
		expect(result.current.sourceLanguage).toBe('auto');
		expect(result.current.phase).toBe('ready');
		expect(backend.preparePage).toHaveBeenCalledWith({
			sourceLanguage: 'auto',
			targetLanguage: 'es',
		});
	});

	it('persists the new target language after a swap', async () => {
		await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: 'es' });
		const { backend } = createBackend();
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.loading).toBe(false));

		act(() => {
			result.current.setSourceLanguage('en');
		});
		act(() => {
			result.current.swapLanguages();
		});

		await waitFor(async () => {
			const stored = await browser.storage.local.get(TARGET_LANGUAGE_STORAGE_KEY);

			expect(stored[TARGET_LANGUAGE_STORAGE_KEY]).toBe('en');
		});
	});

	it('restores the download phase when a model download is still running', async () => {
		const preparePage = vi.fn(async () => ({
			sourceLanguage: 'en',
			missingModels: createMissingModels('model-a', 'downloading'),
			tabId: 7,
		}));
		const { backend } = createBackend({ preparePage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('downloading'));

		expect(result.current.statusMessage).toBe('Downloading the translation model…');
		expect(backend.downloadModel).not.toHaveBeenCalled();
	});

	it('ignores missing models that are not being downloaded on reopen', async () => {
		const preparePage = vi.fn(async () => ({
			sourceLanguage: 'en',
			missingModels: createMissingModels('model-a', 'not_installed'),
			tabId: 7,
		}));
		const { backend } = createBackend({ preparePage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.loading).toBe(false));

		expect(result.current.phase).toBe('ready');
		expect(backend.downloadModel).not.toHaveBeenCalled();
	});

	it('downloads missing models and starts the translation after they complete', async () => {
		const startPage = vi
			.fn<PopupBackend['startPage']>()
			.mockResolvedValueOnce({
				started: false,
				missingModels: createMissingModels('model-a', 'not_installed'),
				tabId: 7,
			})
			.mockResolvedValueOnce({ started: true, state: createSnapshot('translating'), tabId: 7 });

		const { backend, emitCompleted } = createBackend({ startPage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		act(() => result.current.start());

		await waitFor(() => expect(result.current.phase).toBe('downloading'));
		expect(backend.downloadModel).toHaveBeenCalledWith('model-a');

		act(() => emitCompleted({ operationId: 'op-model-a', modelId: 'model-a' }));

		await waitFor(() => expect(result.current.phase).toBe('translating'));
		expect(startPage).toHaveBeenCalledTimes(2);
		expect(startPage).toHaveBeenLastCalledWith({
			sourceLanguage: 'auto',
			targetLanguage: 'en',
			expectedTabId: 7,
		});
	});

	it('does not resume the translation after reopening when downloads complete', async () => {
		const preparePage = vi
			.fn<PopupBackend['preparePage']>()
			.mockResolvedValueOnce({
				sourceLanguage: 'en',
				missingModels: createMissingModels('model-a', 'downloading'),
				tabId: 7,
			})
			.mockResolvedValue({ sourceLanguage: 'en', tabId: 7 });

		const { backend, emitCompleted } = createBackend({ preparePage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('downloading'));

		act(() => emitCompleted({ operationId: 'op-model-a', modelId: 'model-a' }));

		await waitFor(() => expect(result.current.phase).toBe('ready'));
		expect(backend.startPage).not.toHaveBeenCalled();
	});

	it('starts the requested translation once the preflight reports the models ready', async () => {
		const startPage = vi
			.fn<PopupBackend['startPage']>()
			.mockResolvedValueOnce({
				started: false,
				missingModels: createMissingModels('model-a', 'not_installed'),
				tabId: 7,
			})
			.mockResolvedValue({ started: true, state: createSnapshot('translating'), tabId: 7 });
		const preparePage = vi
			.fn<PopupBackend['preparePage']>()
			.mockResolvedValue({ sourceLanguage: 'en', tabId: 7 });

		const { backend, emitCompleted } = createBackend({ startPage, preparePage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		act(() => result.current.start());
		await waitFor(() => expect(result.current.phase).toBe('downloading'));

		act(() => emitCompleted({ operationId: 'op-model-a', modelId: 'model-a' }));

		await waitFor(() => expect(result.current.phase).toBe('translating'));
		expect(startPage).toHaveBeenCalledTimes(2);
	});

	it('shows a human-readable message when the start is rejected', async () => {
		const startPage = vi.fn(async () => {
			throw Object.assign(new Error('SOURCE_LANGUAGE_UNDETECTED'), {
				code: 'SOURCE_LANGUAGE_UNDETECTED',
			});
		});
		const { backend } = createBackend({ startPage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		act(() => result.current.start());

		await waitFor(() => expect(result.current.phase).toBe('error'));
		expect(result.current.statusMessage).toBe(
			'Couldn’t detect the page language — choose the source language manually.',
		);
	});

	it('sends the tab id from the last state response with the next start', async () => {
		const getPageState = vi.fn(async () => ({ state: createSnapshot('idle'), tabId: 9 }));
		const { backend } = createBackend({ getPageState });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		act(() => result.current.start());

		await waitFor(() =>
			expect(backend.startPage).toHaveBeenCalledWith({
				sourceLanguage: 'auto',
				targetLanguage: 'en',
				expectedTabId: 9,
			}),
		);
	});

	it('refreshes the page state and the preparation when the active tab changes', async () => {
		const getPageState = vi
			.fn<PopupBackend['getPageState']>()
			.mockResolvedValueOnce({ state: createSnapshot('idle'), tabId: 7 })
			.mockResolvedValueOnce({ state: createSnapshot('translated'), tabId: 11 });

		const { backend } = createBackend({ getPageState });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		await act(async () => {
			await fakeBrowser.tabs.onActivated.trigger({ tabId: 11, windowId: 1 });
		});

		await waitFor(() => expect(result.current.phase).toBe('translated'));
		expect(backend.preparePage).toHaveBeenCalledTimes(2);
	});

	it('cancels a running translation when the target language changes', async () => {
		const getPageState = vi.fn(async () => ({
			state: createSnapshot('translating'),
			tabId: 7,
		}));
		const { backend } = createBackend({ getPageState });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('translating'));

		act(() => result.current.setTargetLanguage('es'));

		await waitFor(() => expect(backend.cancelPage).toHaveBeenCalledWith(7));

		const stored = await browser.storage.local.get(TARGET_LANGUAGE_STORAGE_KEY);
		expect(stored[TARGET_LANGUAGE_STORAGE_KEY]).toBe('es');
	});

	it('restores the original page and refreshes the state', async () => {
		const getPageState = vi
			.fn<PopupBackend['getPageState']>()
			.mockResolvedValueOnce({ state: createSnapshot('translated'), tabId: 7 })
			.mockResolvedValue({ state: createSnapshot('idle'), tabId: 7 });

		const { backend } = createBackend({ getPageState });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('translated'));

		act(() => result.current.restore());

		await waitFor(() => expect(result.current.phase).toBe('ready'));
		expect(backend.restorePage).toHaveBeenCalledWith(7);
	});

	it('clears the download phase when the download fails', async () => {
		const startPage = vi.fn(async () => ({
			started: false,
			missingModels: createMissingModels('model-a', 'not_installed'),
			tabId: 7,
		}));
		const { backend, emitFailed } = createBackend({ startPage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		act(() => result.current.start());
		await waitFor(() => expect(result.current.phase).toBe('downloading'));

		act(() => emitFailed({ operationId: 'op-model-a', modelId: 'model-a' }));

		await waitFor(() => expect(result.current.phase).toBe('error'));
		expect(result.current.statusMessage).toBe('The translation model download failed. Try again.');
	});

	it('ignores download failures of models outside the pending pair', async () => {
		const startPage = vi.fn(async () => ({
			started: false,
			missingModels: createMissingModels('model-a', 'not_installed'),
			tabId: 7,
		}));
		const { backend, emitFailed } = createBackend({ startPage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		act(() => result.current.start());
		await waitFor(() => expect(result.current.phase).toBe('downloading'));

		act(() => emitFailed({ operationId: 'op-model-b', modelId: 'model-b' }));

		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(result.current.phase).toBe('downloading');
		expect(result.current.statusMessage).not.toBe(
			'The translation model download failed. Try again.',
		);
	});

	it('ignores download events of another operation for the same model', async () => {
		const startPage = vi.fn(async () => ({
			started: false,
			missingModels: [{ modelId: 'model-a', status: 'downloading' as const, operationId: 'op-1' }],
			tabId: 7,
		}));
		const { backend, emitFailed } = createBackend({ startPage });
		const { result } = renderHook(() => usePageTranslation(backend));

		await waitFor(() => expect(result.current.phase).toBe('ready'));

		act(() => result.current.start());
		await waitFor(() => expect(result.current.phase).toBe('downloading'));

		act(() => emitFailed({ operationId: 'op-stale', modelId: 'model-a' }));

		await new Promise((resolve) => setTimeout(resolve, 10));

		expect(result.current.phase).toBe('downloading');
		expect(result.current.statusMessage).not.toBe(
			'The translation model download failed. Try again.',
		);
	});
});
