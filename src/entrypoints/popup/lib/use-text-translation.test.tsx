// @vitest-environment jsdom
import { cleanup, renderHook, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PopupBackend } from './backend';
import { createDictionaryRuleBackendStub, dictionaryState } from './testing';
import { TEXT_TRANSLATION_DEBOUNCE_MS, useTextTranslation } from './use-text-translation';

import type { ModelCheckResult, TranslationResult } from '@/shared/messaging';

type Deferred<T> = {
	promise: Promise<T>;
	resolve: (value: T) => void;
	reject: (error: unknown) => void;
};

function createDeferred<T>(): Deferred<T> {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};

	const promise = new Promise<T>((promiseResolve, promiseReject) => {
		resolve = promiseResolve;
		reject = promiseReject;
	});

	return { promise, resolve, reject };
}

type TranslationCall = {
	payload: { sourceLanguage: string; targetLanguage: string; text: string };
	requestId: string;
	deferred: Deferred<TranslationResult>;
};

type ModelCheck = ModelCheckResult;

function result(text: string): TranslationResult {
	return {
		translatedText: text,
		sourceLanguage: 'en',
		targetLanguage: 'es',
		route: { languages: ['en', 'es'], modelIds: ['en-es'] },
	};
}

function modelNotFound(models: Array<{ modelId: string; status: string; operationId?: string }>) {
	return Object.assign(new Error('MODEL_NOT_FOUND'), {
		code: 'MODEL_NOT_FOUND',
		message: 'Missing models.',
		retryable: false,
		details: { models },
	});
}

function createBackend(overrides: Partial<PopupBackend> = {}) {
	const calls: TranslationCall[] = [];
	const cancelText = vi.fn(async () => ({ cancelled: true }));
	const checkModel = vi.fn(async (modelId: string): Promise<ModelCheck> => ({
		modelId,
		available: true,
		status: 'installed',
	}));
	const getOperationStatus = vi.fn(async (operationId: string) => ({
		operationId,
		modelId: 'en-es',
		status: 'downloading' as const,
		downloadedBytes: 10,
	}));
	const downloadModel = vi.fn(async (modelId: string) => ({
		operationId: `op-${modelId}`,
		status: 'accepted' as const,
	}));
	const completedListeners = new Set<(payload: { operationId: string; modelId: string }) => void>();
	const failedListeners = new Set<(payload: { operationId: string; modelId: string }) => void>();

	const backend: PopupBackend = {
		getLanguages: vi.fn(async () => ({
			languages: ['en', 'es'],
			pairs: [{ sourceLanguage: 'en', targetLanguage: 'es' }],
		})),
		getPairStatuses: vi.fn(async () => ({ statuses: [] })),
		getDictionaryState: vi.fn(async () => dictionaryState()),
		...createDictionaryRuleBackendStub(),
		onModelStatusChanged: () => () => {},

		translateText: vi.fn((payload, requestId) => {
			const deferred = createDeferred<TranslationResult>();

			calls.push({ payload, requestId, deferred });

			return deferred.promise;
		}),
		cancelText,
		checkModel,
		getOperationStatus,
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
		downloadModel,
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
		calls,
		cancelText: backend.cancelText as typeof cancelText,
		checkModel: backend.checkModel as typeof checkModel,
		getOperationStatus: backend.getOperationStatus as typeof getOperationStatus,
		downloadModel: backend.downloadModel as typeof downloadModel,
	};
}

type Options = {
	sourceLanguage: string;
	targetLanguage: string;
	text: string;
	enabled: boolean;
	onRequestSettled?: () => void;
	initialDisplayed?: {
		sourceLanguage: string;
		targetLanguage: string;
		sourceText: string;
		translatedText: string;
		dictionaryFingerprint?: string;
	};
};

function renderTranslation(backend: PopupBackend, initial: Partial<Options> = {}) {
	const options: Options = {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		text: '',
		enabled: true,
		...initial,
	};
	const { result, rerender } = renderHook(
		({ current }: { current: Options }) => useTextTranslation(current, backend),
		{ initialProps: { current: options } },
	);

	return {
		result,
		update(next: Partial<Options>) {
			Object.assign(options, next);
			rerender({ current: { ...options } });
		},
	};
}

async function resolveCall(call: TranslationCall, text: string) {
	await act(async () => {
		call.deferred.resolve(result(text));
	});
}

describe('useTextTranslation', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(async () => {
		cleanup();
		vi.useRealTimers();

		// The unmount flush writes pending text; let it settle before the
		// storage is cleared for the next test.
		await new Promise((resolve) => setTimeout(resolve, 350));
		await browser.storage.local.clear();
	});

	it('debounces typing and sends only the latest text', async () => {
		const { backend, calls } = createBackend();
		const { update } = renderTranslation(backend);

		update({ text: 'Hello' });

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS - 100);
		});
		update({ text: 'Hello world' });

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS - 1);
		});
		expect(calls).toHaveLength(0);

		await act(async () => {
			vi.advanceTimersByTime(1);
		});

		expect(calls).toHaveLength(1);
		expect(calls[0]?.payload.text).toBe('Hello world');
	});

	it('reports a request as in flight only after the debounce dispatches it', async () => {
		const { backend, calls } = createBackend();
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });

		expect(result.current.status).toBe('translating');
		expect(result.current.requestInFlight).toBe(false);

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(calls).toHaveLength(1);
		expect(result.current.requestInFlight).toBe(true);

		await resolveCall(calls[0]!, 'Hola');

		expect(result.current.requestInFlight).toBe(false);
	});

	it('stops reporting a request as in flight when the text changes mid-flight', async () => {
		const { backend, calls } = createBackend();
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(result.current.requestInFlight).toBe(true);

		update({ text: 'Hello again' });

		expect(result.current.requestInFlight).toBe(false);
		expect(calls).toHaveLength(1);
	});

	it('shows the result once the request resolves', async () => {
		const { backend, calls } = createBackend();
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(result.current.status).toBe('translating');
		expect(result.current.statusMessage).toBe('Translating…');

		await resolveCall(calls[0]!, 'Hola');

		expect(result.current.translatedText).toBe('Hola');
		expect(result.current.status).toBe('idle');
	});

	it('notifies onRequestSettled after each text request settles', async () => {
		const { backend, calls } = createBackend();
		const settled = vi.fn();
		const { update } = renderTranslation(backend, { onRequestSettled: settled });

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(settled).not.toHaveBeenCalled();

		await resolveCall(calls[0]!, 'Hola');

		expect(settled).toHaveBeenCalledTimes(1);

		update({ text: 'Hello again' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await resolveCall(calls[1]!, 'Hola de nuevo');

		expect(settled).toHaveBeenCalledTimes(2);
	});

	it('cancels the in-flight request and ignores its late result', async () => {
		const { backend, calls, cancelText } = createBackend();
		const { result, update } = renderTranslation(backend);

		update({ text: 'First' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		const firstRequestId = calls[0]!.requestId;

		update({ text: 'Second' });
		expect(cancelText).toHaveBeenCalledWith(firstRequestId);

		await resolveCall(calls[0]!, 'stale');

		expect(result.current.translatedText).toBe('');

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await resolveCall(calls[1]!, 'fresh');

		expect(result.current.translatedText).toBe('fresh');
		expect(result.current.status).toBe('idle');
	});

	it('clears the result and cancels when the text becomes empty', async () => {
		const { backend, calls, cancelText } = createBackend();
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		const requestId = calls[0]!.requestId;

		update({ text: '   ' });

		expect(cancelText).toHaveBeenCalledWith(requestId);
		expect(result.current.status).toBe('idle');
		expect(result.current.translatedText).toBe('');
	});

	it('dispatches immediately when the language pair changes', async () => {
		const { backend, calls } = createBackend();
		const { update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(calls).toHaveLength(1);

		update({ targetLanguage: 'ru' });

		expect(calls).toHaveLength(2);
		expect(calls[1]?.payload.targetLanguage).toBe('ru');
	});

	it('does not request anything while disabled', async () => {
		const { backend, calls } = createBackend();
		const { update } = renderTranslation(backend, { enabled: false });

		update({ text: 'Hello' });

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS * 2);
		});

		expect(calls).toHaveLength(0);
	});

	it('shows the restored result only while it matches the text', async () => {
		const { backend, calls } = createBackend();
		const { result, update } = renderTranslation(backend, {
			text: 'Hello',
			initialDisplayed: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sourceText: 'Hello',
				translatedText: 'Hola',
			},
		});

		expect(result.current.translatedText).toBe('Hola');
		expect(calls).toHaveLength(0);

		update({ text: 'Hello world' });

		expect(result.current.translatedText).toBe('');
		expect(calls).toHaveLength(0);
	});

	it('keeps a restored result whose dictionary version is still the active one', async () => {
		const { backend, calls } = createBackend({
			getDictionaryState: vi.fn(async () => dictionaryState({ fingerprint: 'aaaa' })),
		});
		const { result } = renderTranslation(backend, {
			text: 'Hello',
			initialDisplayed: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sourceText: 'Hello',
				translatedText: 'Hola',
				dictionaryFingerprint: 'aaaa',
			},
		});

		await act(async () => {
			vi.advanceTimersByTime(0);
		});

		expect(result.current.translatedText).toBe('Hola');
		expect(result.current.status).toBe('idle');
		expect(calls).toHaveLength(0);
	});

	it('re-requests a restored result the active rules no longer produce', async () => {
		const { backend, calls } = createBackend({
			getDictionaryState: vi.fn(async () => dictionaryState({ fingerprint: 'bbbb' })),
		});
		const { result } = renderTranslation(backend, {
			text: 'Hello',
			initialDisplayed: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sourceText: 'Hello',
				translatedText: 'Hola',
				dictionaryFingerprint: 'aaaa',
			},
		});

		await act(async () => {
			vi.advanceTimersByTime(0);
		});

		expect(calls).toHaveLength(1);
		expect(calls[0]?.payload.text).toBe('Hello');
		expect(result.current.status).toBe('translating');

		await resolveCall(calls[0]!, 'Hola de nuevo');

		expect(result.current.translatedText).toBe('Hola de nuevo');
	});

	it('keeps a restored result when the active dictionary version cannot be read', async () => {
		const { backend, calls } = createBackend({
			getDictionaryState: vi.fn(async () => {
				throw new Error('The dictionary store is unavailable.');
			}),
		});
		const { result } = renderTranslation(backend, {
			text: 'Hello',
			initialDisplayed: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sourceText: 'Hello',
				translatedText: 'Hola',
				dictionaryFingerprint: 'aaaa',
			},
		});

		await act(async () => {
			vi.advanceTimersByTime(0);
		});

		expect(result.current.translatedText).toBe('Hola');
		expect(result.current.status).toBe('idle');
		expect(calls).toHaveLength(0);
	});

	it('does not restore a second request for text the user already replaced', async () => {
		const { backend, calls } = createBackend({
			getDictionaryState: vi.fn(async () => dictionaryState({ fingerprint: 'bbbb' })),
		});
		const { update } = renderTranslation(backend, {
			text: 'Hello',
			initialDisplayed: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sourceText: 'Hello',
				translatedText: 'Hola',
				dictionaryFingerprint: 'aaaa',
			},
		});

		update({ text: 'Hello world' });

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(calls).toHaveLength(1);
		expect(calls[0]?.payload.text).toBe('Hello world');
	});

	it('ignores a delayed dictionary check for swapped text after a newer request starts', async () => {
		const version = createDeferred<ReturnType<typeof dictionaryState>>();
		const { backend, calls, cancelText } = createBackend({
			getDictionaryState: vi.fn(() => version.promise),
		});
		const { result: translation, update } = renderTranslation(backend);

		act(() => {
			translation.current.seedSwappedText({
				sourceLanguage: 'es',
				targetLanguage: 'en',
				text: 'Hola',
				translatedText: 'Hello',
			});
		});
		update({ sourceLanguage: 'es', targetLanguage: 'en', text: 'Hola' });
		update({ text: 'Buenos días' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});
		expect(calls).toHaveLength(1);
		expect(calls[0]?.payload.text).toBe('Buenos días');

		await act(async () => {
			version.resolve(dictionaryState({ fingerprint: 'changed-version' }));
		});

		expect(calls).toHaveLength(1);
		expect(cancelText).not.toHaveBeenCalled();
		await resolveCall(calls[0]!, 'Good morning');
		expect(translation.current.translatedText).toBe('Good morning');
	});

	it('detects an already running download from MODEL_NOT_FOUND and resumes without downloading again', async () => {
		let checkCount = 0;

		const { backend, calls, checkModel, downloadModel } = createBackend({
			checkModel: vi.fn(async (modelId: string): Promise<ModelCheck> => {
				checkCount += 1;

				return checkCount === 1
					? { modelId, available: false, status: 'downloading', operationId: 'op-running' }
					: { modelId, available: true, status: 'installed' };
			}),
		});
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			calls[0]!.deferred.reject(
				modelNotFound([{ modelId: 'en-es', status: 'downloading', operationId: 'op-running' }]),
			);
		});

		expect(result.current.status).toBe('downloading');
		expect(downloadModel).not.toHaveBeenCalled();

		await act(async () => {
			vi.advanceTimersByTime(0);
		});
		await act(async () => {
			vi.advanceTimersByTime(1_100);
		});

		expect(downloadModel).not.toHaveBeenCalled();
		expect(checkModel).toHaveBeenCalledWith('en-es');
		expect(calls).toHaveLength(2);
	});

	it('summarizes download progress for the language pair', async () => {
		let checkCount = 0;

		const { backend, calls } = createBackend({
			checkModel: vi.fn(async (modelId: string): Promise<ModelCheck> => {
				checkCount += 1;

				return checkCount === 1
					? { modelId, available: false, status: 'downloading', operationId: 'op-running' }
					: { modelId, available: true, status: 'installed' };
			}),
			getOperationStatus: vi.fn(async (operationId: string) => ({
				operationId,
				modelId: 'en-es',
				status: 'downloading' as const,
				downloadedBytes: 40,
				totalBytes: 100,
			})),
		});
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			calls[0]!.deferred.reject(
				modelNotFound([{ modelId: 'en-es', status: 'downloading', operationId: 'op-running' }]),
			);
		});

		expect(result.current.downloadProgress).toEqual({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			downloadedBytes: 0,
		});

		await act(async () => {
			vi.advanceTimersByTime(0);
		});

		expect(result.current.downloadProgress).toEqual({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			downloadedBytes: 40,
			totalBytes: 100,
			percentage: 40,
		});

		await act(async () => {
			vi.advanceTimersByTime(1_100);
		});

		expect(result.current.downloadProgress).toBeNull();
	});

	it('starts a download for missing models and retries the translation', async () => {
		const checkModel = vi
			.fn<PopupBackend['checkModel']>()
			.mockResolvedValueOnce({
				modelId: 'en-es',
				available: false,
				status: 'downloading',
				operationId: 'op-en-es',
			})
			.mockResolvedValue({ modelId: 'en-es', available: true, status: 'installed' });
		const { backend, calls, downloadModel } = createBackend({ checkModel });
		const { update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			calls[0]!.deferred.reject(modelNotFound([{ modelId: 'en-es', status: 'not_installed' }]));
		});

		expect(downloadModel).toHaveBeenCalledWith('en-es');

		await act(async () => {
			vi.advanceTimersByTime(0);
		});
		await act(async () => {
			vi.advanceTimersByTime(1_100);
		});

		expect(calls).toHaveLength(2);
		expect(calls[1]?.payload.text).toBe('Hello');
	});

	it('stops waiting when a model download fails and does not restart it', async () => {
		const getOperationStatus = vi.fn(async (operationId: string) => ({
			operationId,
			modelId: 'en-es',
			status: 'failed' as const,
			downloadedBytes: 0,
		}));
		const checkModel = vi.fn(async (modelId: string) => ({
			modelId,
			available: false,
			status: 'downloading' as const,
			operationId: 'op-en-es',
		}));
		const { backend, calls, downloadModel } = createBackend({
			checkModel,
			getOperationStatus,
		});
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			calls[0]!.deferred.reject(modelNotFound([{ modelId: 'en-es', status: 'not_installed' }]));
		});

		await act(async () => {
			vi.advanceTimersByTime(600);
		});

		expect(result.current.status).toBe('error');
		expect(result.current.statusMessage).toBe('The translation model download failed.');
		expect(result.current.statusTone).toBe('error');
		expect(downloadModel).toHaveBeenCalledTimes(1);
	});

	it('shows a readable error for translation failures and keeps the text for retry', async () => {
		const { backend, calls } = createBackend();
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			calls[0]!.deferred.reject(
				Object.assign(new Error('unsupported'), {
					code: 'UNSUPPORTED_LANGUAGE_PAIR',
					message: 'Nope',
					retryable: false,
				}),
			);
		});

		expect(result.current.status).toBe('error');
		expect(result.current.statusMessage).toBe('This language pair is not available.');

		act(() => result.current.retry());

		expect(calls).toHaveLength(2);
		expect(calls[1]?.payload.text).toBe('Hello');
	});

	it('fails the waiter when check requests never resolve', async () => {
		const never = new Promise<ModelCheck>(() => {});
		const { backend, calls } = createBackend({
			checkModel: vi.fn(() => never),
		});
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			calls[0]!.deferred.reject(
				modelNotFound([{ modelId: 'en-es', status: 'downloading', operationId: 'op-x' }]),
			);
		});

		await act(async () => {
			vi.advanceTimersByTime(11 * 60_000);
		});

		expect(result.current.status).toBe('error');
		expect(result.current.statusMessage).toBe('The translation model download is taking too long.');
	});

	it('keeps the debounce deadline across a model download', async () => {
		let checkCount = 0;
		const { backend, calls } = createBackend({
			checkModel: vi.fn(async (modelId: string): Promise<ModelCheck> => {
				checkCount += 1;

				return checkCount === 1
					? { modelId, available: false, status: 'downloading', operationId: 'op-1' }
					: { modelId, available: true, status: 'installed' };
			}),
		});
		const { update } = renderTranslation(backend);

		update({ text: 'A' });
		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await act(async () => {
			calls[0]!.deferred.reject(
				modelNotFound([{ modelId: 'en-es', status: 'downloading', operationId: 'op-1' }]),
			);
		});

		update({ text: 'B' });

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS - 100);
		});
		update({ text: 'A' });

		await act(async () => {
			vi.advanceTimersByTime(100);
		});

		expect(calls).toHaveLength(1);
	});

	it('shows the seeded answer for the reverse pair without requesting it again', async () => {
		const { backend, calls } = createBackend();
		const { result, update } = renderTranslation(backend);

		update({ text: 'Hello' });

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		await resolveCall(calls[0]!, 'Hola');

		expect(result.current.translatedText).toBe('Hola');

		act(() => {
			result.current.seedSwappedText({
				sourceLanguage: 'es',
				targetLanguage: 'en',
				text: 'Hola',
				translatedText: 'Hello',
			});
		});

		update({ sourceLanguage: 'es', targetLanguage: 'en', text: 'Hola' });

		expect(result.current.translatedText).toBe('Hello');
		expect(calls).toHaveLength(1);
	});

	it('drops a seed that does not match the pair the languages changed to', async () => {
		const { backend, calls } = createBackend();
		const { result, update } = renderTranslation(backend, { text: 'Hello' });

		act(() => {
			result.current.seedSwappedText({
				sourceLanguage: 'es',
				targetLanguage: 'en',
				text: 'Hola',
				translatedText: 'Hello',
			});
		});

		update({ sourceLanguage: 'de', targetLanguage: 'en', text: 'Hallo' });

		expect(result.current.translatedText).toBe('');

		await act(async () => {
			vi.advanceTimersByTime(TEXT_TRANSLATION_DEBOUNCE_MS);
		});

		expect(calls).toHaveLength(1);
		expect(calls[0]?.payload).toEqual({
			sourceLanguage: 'de',
			targetLanguage: 'en',
			text: 'Hallo',
		});
	});
});
