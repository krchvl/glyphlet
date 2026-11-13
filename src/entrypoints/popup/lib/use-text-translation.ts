import { useCallback, useEffect, useRef, useState } from 'react';

import { createPopupBackend, describeTranslationError } from './backend';
import type { PopupBackend } from './backend';
import { clearLastTextResult, saveLastTextResult, saveSourceText } from './preferences';

import { generateIdentifier, isProtocolError } from '@/shared/messaging';
import type { ModelStatus, PageModelStatus, TranslationTextStartPayload } from '@/shared/messaging';

export const TEXT_TRANSLATION_DEBOUNCE_MS = 400;

const SOURCE_TEXT_SAVE_DEBOUNCE_MS = 300;
const WAITER_POLL_INTERVAL_MS = 500;
const WAITER_REQUEST_TIMEOUT_MS = 5_000;
const WAITER_WATCHDOG_INTERVAL_MS = 30_000;
const WAITER_STALL_TIMEOUT_MS = 10 * 60_000;

export type TextTranslationStatus = 'idle' | 'translating' | 'downloading' | 'error';

export type UseTextTranslationOptions = {
	sourceLanguage: string;
	targetLanguage: string;
	text: string;
	enabled: boolean;
	// The result restored from storage on popup open; it is only shown while its
	// tuple still matches the current text and pair.
	initialDisplayed?: {
		sourceLanguage: string;
		targetLanguage: string;
		sourceText: string;
		translatedText: string;
	};
};

export type UseTextTranslationResult = {
	status: TextTranslationStatus;
	translatedText: string;
	statusMessage: string | null;
	statusTone: 'neutral' | 'error';
	retry: () => void;
};

type TranslationTuple = {
	sourceLanguage: string;
	targetLanguage: string;
	text: string;
};

type ActiveRequest = {
	requestId: string;
	sequence: number;
};

type DisplayedResult = TranslationTuple & {
	translatedText: string;
};

type WaiterEntry = {
	modelId: string;
	status: ModelStatus;
	operationId?: string;
	startedByWaiter: boolean;
	lastOperationStatus?: string;
	lastDownloadedBytes?: number;
};

type DownloadWaiter = {
	sourceLanguage: string;
	targetLanguage: string;
	cycleId: number;
	entries: Map<string, WaiterEntry>;
	pollTimer: number | null;
	watchdogTimer: number | null;
	lastProgressAt: number;
	iterationInFlight: boolean;
};

const DOWNLOAD_ERROR_MESSAGE = 'The translation model download failed.';
const DOWNLOAD_STALL_MESSAGE = 'The translation model download is taking too long.';
const UNKNOWN_MODEL_STATUS_MESSAGE = 'The translation model is not available.';

function tuplesEqual(left: TranslationTuple, right: TranslationTuple): boolean {
	return (
		left.sourceLanguage === right.sourceLanguage &&
		left.targetLanguage === right.targetLanguage &&
		left.text === right.text
	);
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), timeoutMs);

		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			() => {
				clearTimeout(timer);
				resolve(null);
			},
		);
	});
}

function readMissingModels(error: unknown): PageModelStatus[] | null {
	if (!isProtocolError(error) || error.code !== 'MODEL_NOT_FOUND') {
		return null;
	}

	const details = error.details;

	if (typeof details !== 'object' || details === null || !('models' in details)) {
		return [];
	}

	const models = (details as { models?: unknown }).models;

	if (!Array.isArray(models)) {
		return [];
	}

	const parsed: PageModelStatus[] = [];

	for (const item of models) {
		if (typeof item !== 'object' || item === null) {
			return [];
		}

		const candidate = item as { modelId?: unknown; status?: unknown; operationId?: unknown };

		if (typeof candidate.modelId !== 'string' || typeof candidate.status !== 'string') {
			return [];
		}

		if (
			candidate.status !== 'not_installed' &&
			candidate.status !== 'downloading' &&
			candidate.status !== 'installed' &&
			candidate.status !== 'corrupted'
		) {
			return [];
		}

		const model: PageModelStatus = {
			modelId: candidate.modelId,
			status: candidate.status,
		};

		if (typeof candidate.operationId === 'string' && candidate.operationId.length > 0) {
			model.operationId = candidate.operationId;
		}

		parsed.push(model);
	}

	return parsed;
}

export function useTextTranslation(
	options: UseTextTranslationOptions,
	backendOverride?: PopupBackend,
): UseTextTranslationResult {
	const [backend] = useState(() => backendOverride ?? createPopupBackend());
	const [status, setStatus] = useState<TextTranslationStatus>('idle');
	const [translatedText, setTranslatedText] = useState(
		() => options.initialDisplayed?.translatedText ?? '',
	);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const mountedRef = useRef(true);
	const desiredRef = useRef<TranslationTuple>({
		sourceLanguage: options.sourceLanguage,
		targetLanguage: options.targetLanguage,
		text: options.text,
	});
	const enabledRef = useRef(options.enabled);
	const sequenceRef = useRef(0);
	const activeRef = useRef<ActiveRequest | null>(null);
	const displayedRef = useRef<DisplayedResult | null>(
		options.initialDisplayed
			? {
					sourceLanguage: options.initialDisplayed.sourceLanguage,
					targetLanguage: options.initialDisplayed.targetLanguage,
					text: options.initialDisplayed.sourceText,
					translatedText: options.initialDisplayed.translatedText,
				}
			: null,
	);
	const debounceTimerRef = useRef<number | null>(null);
	const textSaveTimerRef = useRef<number | null>(null);
	const waiterRef = useRef<DownloadWaiter | null>(null);
	const cycleRef = useRef(0);
	const deadlineRef = useRef(0);
	const scheduleDispatchRef = useRef<(delayMs: number) => void>(() => {});

	const clearDebounceTimer = useCallback(() => {
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
	}, []);

	const stopWaiter = useCallback(() => {
		const waiter = waiterRef.current;

		cycleRef.current += 1;

		if (!waiter) {
			return;
		}

		if (waiter.pollTimer !== null) {
			window.clearTimeout(waiter.pollTimer);
		}

		if (waiter.watchdogTimer !== null) {
			window.clearInterval(waiter.watchdogTimer);
		}

		waiterRef.current = null;
	}, []);

	const failWaiter = useCallback(
		(message: string) => {
			stopWaiter();

			if (!mountedRef.current) {
				return;
			}

			setStatus('error');
			setErrorMessage(message);
		},
		[stopWaiter],
	);

	const invalidateActiveRequest = useCallback(() => {
		sequenceRef.current += 1;

		const active = activeRef.current;

		activeRef.current = null;

		if (active) {
			void backend.cancelText(active.requestId).catch(() => undefined);
		}
	}, [backend]);

	const runWaiterIteration = useCallback(async () => {
		const waiter = waiterRef.current;

		if (!waiter || waiter.iterationInFlight) {
			return;
		}

		const cycleId = waiter.cycleId;

		waiter.iterationInFlight = true;

		const entries = [...waiter.entries.values()];

		const checks = await Promise.all(
			entries.map(async (entry) => {
				const check = await withTimeout(
					backend.checkModel(entry.modelId),
					WAITER_REQUEST_TIMEOUT_MS,
				);
				const operation = entry.operationId
					? await withTimeout(
							backend.getOperationStatus(entry.operationId),
							WAITER_REQUEST_TIMEOUT_MS,
						)
					: null;

				return { entry, check, operation };
			}),
		);

		const current = waiterRef.current;

		waiter.iterationInFlight = false;

		if (!current || current.cycleId !== cycleId || cycleRef.current !== cycleId) {
			return;
		}

		let allAvailable = true;
		let terminalFailure = false;

		for (const { entry, check, operation } of checks) {
			if (check) {
				if (check.available) {
					entry.status = 'installed';
					current.lastProgressAt = Date.now();

					continue;
				}

				allAvailable = false;

				if (check.status !== entry.status) {
					entry.status = check.status;
					current.lastProgressAt = Date.now();
				}

				if (check.operationId !== undefined && check.operationId !== entry.operationId) {
					entry.operationId = check.operationId;
					current.lastProgressAt = Date.now();
				}

				if (
					!entry.startedByWaiter &&
					entry.status !== 'downloading' &&
					entry.status !== 'installed'
				) {
					terminalFailure = true;
				}
			} else {
				allAvailable = false;
			}

			if (operation) {
				if (operation.status !== entry.lastOperationStatus) {
					entry.lastOperationStatus = operation.status;
					current.lastProgressAt = Date.now();
				}

				if (operation.downloadedBytes !== entry.lastDownloadedBytes) {
					entry.lastDownloadedBytes = operation.downloadedBytes;
					current.lastProgressAt = Date.now();
				}

				if (
					operation.status === 'failed' ||
					operation.status === 'cancelled' ||
					operation.status === 'interrupted'
				) {
					terminalFailure = true;
				}
			}
		}

		if (terminalFailure) {
			failWaiter(DOWNLOAD_ERROR_MESSAGE);

			return;
		}

		if (allAvailable) {
			stopWaiter();

			if (!mountedRef.current) {
				return;
			}

			const desired = desiredRef.current;

			if (
				!enabledRef.current ||
				desired.text.trim() === '' ||
				desired.sourceLanguage !== waiter.sourceLanguage ||
				desired.targetLanguage !== waiter.targetLanguage
			) {
				setStatus('idle');

				return;
			}

			setStatus('translating');
			scheduleDispatchRef.current(Math.max(0, deadlineRef.current - Date.now()));

			return;
		}

		waiter.pollTimer = window.setTimeout(() => void runWaiterIteration(), WAITER_POLL_INTERVAL_MS);
	}, [backend, failWaiter, stopWaiter]);

	const scheduleIterationSoon = useCallback(() => {
		const waiter = waiterRef.current;

		if (!waiter || waiter.iterationInFlight) {
			return;
		}

		if (waiter.pollTimer !== null) {
			window.clearTimeout(waiter.pollTimer);
			waiter.pollTimer = null;
		}

		waiter.pollTimer = window.setTimeout(() => void runWaiterIteration(), 0);
	}, [runWaiterIteration]);

	const startWaiter = useCallback(
		(sourceLanguage: string, targetLanguage: string, models: PageModelStatus[]) => {
			stopWaiter();

			if (!mountedRef.current) {
				return;
			}

			if (models.length === 0) {
				setStatus('error');
				setErrorMessage(UNKNOWN_MODEL_STATUS_MESSAGE);

				return;
			}

			const cycleId = cycleRef.current;
			const waiter: DownloadWaiter = {
				sourceLanguage,
				targetLanguage,
				cycleId,
				entries: new Map(),
				pollTimer: null,
				watchdogTimer: null,
				lastProgressAt: Date.now(),
				iterationInFlight: false,
			};

			for (const model of models) {
				waiter.entries.set(model.modelId, {
					modelId: model.modelId,
					status: model.status,
					operationId: model.operationId,
					startedByWaiter: false,
				});
			}

			waiterRef.current = waiter;
			setStatus('downloading');
			setErrorMessage(null);

			waiter.watchdogTimer = window.setInterval(() => {
				const current = waiterRef.current;

				if (!current || current.cycleId !== cycleId) {
					return;
				}

				if (Date.now() - current.lastProgressAt > WAITER_STALL_TIMEOUT_MS) {
					failWaiter(DOWNLOAD_STALL_MESSAGE);
				}
			}, WAITER_WATCHDOG_INTERVAL_MS);

			for (const entry of waiter.entries.values()) {
				if (entry.status === 'installed') {
					continue;
				}

				if (entry.status === 'downloading') {
					continue;
				}

				if (entry.status !== 'not_installed' && entry.status !== 'corrupted') {
					failWaiter(UNKNOWN_MODEL_STATUS_MESSAGE);

					return;
				}

				entry.startedByWaiter = true;

				void backend
					.downloadModel(entry.modelId)
					.then((result) => {
						if (waiterRef.current === waiter) {
							entry.operationId = result.operationId;
							waiter.lastProgressAt = Date.now();
							scheduleIterationSoon();
						}
					})
					.catch(() => {
						if (waiterRef.current === waiter) {
							failWaiter(DOWNLOAD_ERROR_MESSAGE);
						}
					});
			}

			waiter.pollTimer = window.setTimeout(() => void runWaiterIteration(), 0);
		},
		[backend, failWaiter, runWaiterIteration, scheduleIterationSoon, stopWaiter],
	);

	const dispatchNow = useCallback(() => {
		debounceTimerRef.current = null;

		if (!mountedRef.current) {
			return;
		}

		const desired = desiredRef.current;

		if (!enabledRef.current || desired.text.trim() === '') {
			stopWaiter();
			invalidateActiveRequest();
			setStatus('idle');
			setTranslatedText('');
			setErrorMessage(null);
			displayedRef.current = null;

			return;
		}

		if (waiterRef.current) {
			setStatus('downloading');

			return;
		}

		const displayed = displayedRef.current;

		if (displayed && tuplesEqual(displayed, desired)) {
			setStatus('idle');
			setTranslatedText(displayed.translatedText);
			setErrorMessage(null);

			return;
		}

		invalidateActiveRequest();

		const requestId = generateIdentifier();
		const sequence = sequenceRef.current;
		const payload: TranslationTextStartPayload = {
			sourceLanguage: desired.sourceLanguage,
			targetLanguage: desired.targetLanguage,
			text: desired.text,
		};

		activeRef.current = { requestId, sequence };
		setStatus('translating');
		setErrorMessage(null);
		setTranslatedText('');
		displayedRef.current = null;

		void backend.translateText(payload, requestId).then(
			(result) => {
				if (
					!mountedRef.current ||
					activeRef.current?.requestId !== requestId ||
					sequenceRef.current !== sequence
				) {
					return;
				}

				activeRef.current = null;
				displayedRef.current = { ...desired, translatedText: result.translatedText };
				setTranslatedText(result.translatedText);
				setStatus('idle');
				setErrorMessage(null);
				void saveLastTextResult({
					sourceLanguage: desired.sourceLanguage,
					targetLanguage: desired.targetLanguage,
					sourceText: desired.text,
					translatedText: result.translatedText,
				}).catch(() => undefined);
			},
			(error: unknown) => {
				if (
					!mountedRef.current ||
					activeRef.current?.requestId !== requestId ||
					sequenceRef.current !== sequence
				) {
					return;
				}

				activeRef.current = null;

				const missingModels = readMissingModels(error);

				if (missingModels !== null) {
					startWaiter(desired.sourceLanguage, desired.targetLanguage, missingModels);

					return;
				}

				setStatus('error');
				setErrorMessage(describeTranslationError(error));
			},
		);
	}, [backend, invalidateActiveRequest, startWaiter, stopWaiter]);

	const scheduleDispatch = useCallback(
		(delayMs: number) => {
			clearDebounceTimer();

			if (delayMs <= 0) {
				dispatchNow();

				return;
			}

			debounceTimerRef.current = window.setTimeout(() => dispatchNow(), delayMs);
		},
		[clearDebounceTimer, dispatchNow],
	);

	useEffect(() => {
		scheduleDispatchRef.current = scheduleDispatch;
	}, [scheduleDispatch]);

	const retry = useCallback(() => {
		stopWaiter();
		invalidateActiveRequest();
		displayedRef.current = null;
		deadlineRef.current = Date.now();
		setTranslatedText('');
		setErrorMessage(null);
		setStatus('translating');
		scheduleDispatch(0);
	}, [invalidateActiveRequest, scheduleDispatch, stopWaiter]);

	const persistText = useCallback((value: string) => {
		if (value === '') {
			if (textSaveTimerRef.current !== null) {
				window.clearTimeout(textSaveTimerRef.current);
				textSaveTimerRef.current = null;
			}

			void saveSourceText('').catch(() => undefined);
			void clearLastTextResult().catch(() => undefined);

			return;
		}

		if (textSaveTimerRef.current !== null) {
			window.clearTimeout(textSaveTimerRef.current);
		}

		textSaveTimerRef.current = window.setTimeout(() => {
			textSaveTimerRef.current = null;
			void saveSourceText(value).catch(() => undefined);
		}, SOURCE_TEXT_SAVE_DEBOUNCE_MS);
	}, []);

	// Persists the source text on every change; a closed popup flushes the
	// pending save through the pagehide listener below.
	useEffect(() => {
		persistText(options.text);
	}, [options.text, persistText]);

	useEffect(() => {
		const inputsTuple: TranslationTuple = {
			sourceLanguage: options.sourceLanguage,
			targetLanguage: options.targetLanguage,
			text: options.text,
		};
		const languageChanged = desiredRef.current.sourceLanguage !== inputsTuple.sourceLanguage;
		const targetChanged = desiredRef.current.targetLanguage !== inputsTuple.targetLanguage;
		const textChanged = desiredRef.current.text !== inputsTuple.text;
		const enabledChanged = enabledRef.current !== options.enabled;
		const changed = languageChanged || targetChanged || textChanged || enabledChanged;

		if (!changed) {
			return;
		}

		invalidateActiveRequest();
		setTranslatedText('');
		setErrorMessage(null);
		displayedRef.current = null;

		desiredRef.current = inputsTuple;
		enabledRef.current = options.enabled;

		if (!options.enabled || inputsTuple.text.trim() === '') {
			stopWaiter();
			clearDebounceTimer();
			setStatus('idle');

			return;
		}

		if (waiterRef.current) {
			const waiter = waiterRef.current;

			if (
				waiter.sourceLanguage !== inputsTuple.sourceLanguage ||
				waiter.targetLanguage !== inputsTuple.targetLanguage
			) {
				stopWaiter();
			} else {
				setStatus('downloading');
				clearDebounceTimer();

				return;
			}
		}

		if (languageChanged || targetChanged) {
			deadlineRef.current = Date.now();
		} else {
			deadlineRef.current = Date.now() + TEXT_TRANSLATION_DEBOUNCE_MS;
		}

		setStatus('translating');
		scheduleDispatch(Math.max(0, deadlineRef.current - Date.now()));
	}, [
		clearDebounceTimer,
		invalidateActiveRequest,
		options.enabled,
		options.sourceLanguage,
		options.targetLanguage,
		options.text,
		scheduleDispatch,
		stopWaiter,
	]);

	// The popup can close before the debounced save fires, so pending text is
	// flushed on unload; storage writes are best-effort.
	useEffect(() => {
		const flushPendingText = () => {
			persistText(options.text);
		};

		window.addEventListener('pagehide', flushPendingText);

		return () => {
			window.removeEventListener('pagehide', flushPendingText);
			persistText(options.text);
		};
	}, [options.text, persistText]);

	useEffect(() => {
		const offCompleted = backend.onModelDownloadCompleted(({ modelId }) => {
			const waiter = waiterRef.current;

			if (waiter?.entries.has(modelId)) {
				scheduleIterationSoon();
			}
		});
		const offFailed = backend.onModelDownloadFailed(({ modelId }) => {
			const waiter = waiterRef.current;

			if (waiter?.entries.has(modelId)) {
				scheduleIterationSoon();
			}
		});

		return () => {
			offCompleted();
			offFailed();
		};
	}, [backend, scheduleIterationSoon]);

	useEffect(() => {
		// StrictMode runs mount -> cleanup -> mount in development; a cleanup
		// from the simulated unmount must not leave the hook permanently
		// "unmounted".
		mountedRef.current = true;

		return () => {
			mountedRef.current = false;
			clearDebounceTimer();
			stopWaiter();
			invalidateActiveRequest();
		};
	}, [clearDebounceTimer, invalidateActiveRequest, stopWaiter]);

	let statusMessage: string | null = null;
	let statusTone: 'neutral' | 'error' = 'neutral';

	if (status === 'translating') {
		statusMessage = 'Translating…';
	} else if (status === 'downloading') {
		statusMessage = 'Downloading the translation model…';
	} else if (status === 'error') {
		statusMessage = errorMessage ?? describeTranslationError(null);
		statusTone = 'error';
	}

	return {
		status,
		translatedText,
		statusMessage,
		statusTone,
		retry,
	};
}
