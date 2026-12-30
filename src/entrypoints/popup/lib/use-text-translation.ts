import { useCallback, useEffect, useRef, useState } from 'react';

import { useT } from '@/shared/i18n/react';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
import { translationErrorKey } from '@/shared/translation-errors';
import { createPopupBackend } from './backend';
import type { PopupBackend } from './backend';
import { currentTextPersistenceEpoch, saveLastTextResult } from './preferences';

import {
	generateIdentifier,
	isProtocolError,
	NO_DICTIONARY_RULES_FINGERPRINT,
} from '@/shared/messaging';
import type { ModelStatus, PageModelStatus, TranslationTextStartPayload } from '@/shared/messaging';

export const TEXT_TRANSLATION_DEBOUNCE_MS = 400;

const WAITER_POLL_INTERVAL_MS = 1_000;
const WAITER_REQUEST_TIMEOUT_MS = 5_000;
const WAITER_WATCHDOG_INTERVAL_MS = 30_000;
const WAITER_STALL_TIMEOUT_MS = 10 * 60_000;

// Bounds the dictionary-version read that guards a reuse: a version that cannot be confirmed in
// time costs a fresh request, not a stale answer.
const DICTIONARY_STATE_TIMEOUT_MS = 2_000;

export type TextTranslationStatus = 'idle' | 'translating' | 'downloading' | 'error';

export type ModelDownloadProgress = {
	sourceLanguage: string;
	targetLanguage: string;
	downloadedBytes: number;
	totalBytes?: number;
	percentage?: number;
	// A batch that installs several languages at once names them as a set: one
	// pair would describe only one of the downloads it reports.
	languages?: readonly string[];
};

export type UseTextTranslationOptions = {
	sourceLanguage: string;
	targetLanguage: string;
	text: string;
	enabled: boolean;
	// The background loads engine models while a request runs; the caller
	// refreshes derived state (pair statuses) when a request settles.
	onRequestSettled?: () => void;
	// The result restored from storage on popup open; it is only shown while its
	// tuple still matches the current text and pair.
	initialDisplayed?: {
		sourceLanguage: string;
		targetLanguage: string;
		sourceText: string;
		translatedText: string;
		dictionaryFingerprint?: string;
	};
};

export type UseTextTranslationResult = {
	status: TextTranslationStatus;
	// True only while a translation request is with the background. `status` already reads
	// "translating" during the input debounce, which must not be reported as running work.
	requestInFlight: boolean;
	translatedText: string;
	statusMessage: string | null;
	statusTone: 'neutral' | 'error';
	downloadProgress: ModelDownloadProgress | null;
	retry: () => void;
	seedSwappedText: (seed: SwappedTextSeed) => void;
};

export type SwappedTextSeed = {
	sourceLanguage: string;
	targetLanguage: string;
	text: string;
	translatedText: string;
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
	// The dictionary version that produced this text, so a reuse can check the background still runs
	// those rules instead of showing an answer an edited term produced.
	dictionaryFingerprint: string;
};

type WaiterEntry = {
	modelId: string;
	status: ModelStatus;
	operationId?: string;
	startedByWaiter: boolean;
	lastOperationStatus?: string;
	lastDownloadedBytes?: number;
	lastTotalBytes?: number;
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

// These failures are raised by the download waiter, not by a protocol error, so
// they carry their message key directly.
const DOWNLOAD_ERROR_KEY = 'error.downloadFailed';
const DOWNLOAD_STALL_KEY = 'error.downloadStalled';
const UNKNOWN_MODEL_STATUS_KEY = 'error.modelStatusUnknown';

function downloadProgressEquals(
	left: ModelDownloadProgress | null,
	right: ModelDownloadProgress | null,
): boolean {
	if (left === right) {
		return true;
	}

	if (left === null || right === null) {
		return false;
	}

	return (
		left.sourceLanguage === right.sourceLanguage &&
		left.targetLanguage === right.targetLanguage &&
		left.downloadedBytes === right.downloadedBytes &&
		left.totalBytes === right.totalBytes &&
		left.percentage === right.percentage
	);
}

function summarizeDownloadProgress(waiter: DownloadWaiter): ModelDownloadProgress {
	let downloadedBytes = 0;
	let totalBytes = 0;
	let totalKnown = true;
	let hasPendingEntry = false;

	for (const entry of waiter.entries.values()) {
		if (entry.status === 'installed') {
			continue;
		}

		hasPendingEntry = true;
		downloadedBytes += entry.lastDownloadedBytes ?? 0;

		if (entry.lastTotalBytes === undefined) {
			totalKnown = false;
		} else {
			totalBytes += entry.lastTotalBytes;
		}
	}

	const percentage =
		hasPendingEntry && totalKnown && totalBytes > 0
			? Math.min(100, Math.floor((downloadedBytes / totalBytes) * 100))
			: undefined;

	return {
		sourceLanguage: waiter.sourceLanguage,
		targetLanguage: waiter.targetLanguage,
		downloadedBytes,
		...(totalKnown && totalBytes > 0 ? { totalBytes } : {}),
		...(percentage === undefined ? {} : { percentage }),
	};
}

function tuplesEqual(left: TranslationTuple, right: TranslationTuple): boolean {
	// Request identity only: the dictionary version a displayed answer was produced under is a
	// property of the result, and is confirmed separately before a reuse.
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
	const t = useT();
	const [status, setStatus] = useState<TextTranslationStatus>('idle');
	const [requestInFlight, setRequestInFlight] = useState(false);
	const [translatedText, setTranslatedText] = useState(
		() => options.initialDisplayed?.translatedText ?? '',
	);
	const [errorKey, setErrorKey] = useState<MessageKey | null>(null);
	const [downloadProgress, setDownloadProgress] = useState<ModelDownloadProgress | null>(null);

	const mountedRef = useRef(true);
	const downloadProgressRef = useRef<ModelDownloadProgress | null>(null);
	const desiredRef = useRef<TranslationTuple>({
		sourceLanguage: options.sourceLanguage,
		targetLanguage: options.targetLanguage,
		text: options.text,
	});
	const enabledRef = useRef(options.enabled);
	const onRequestSettledRef = useRef(options.onRequestSettled);
	const sequenceRef = useRef(0);
	const activeRef = useRef<ActiveRequest | null>(null);
	const displayedRef = useRef<DisplayedResult | null>(
		options.initialDisplayed
			? {
					sourceLanguage: options.initialDisplayed.sourceLanguage,
					targetLanguage: options.initialDisplayed.targetLanguage,
					text: options.initialDisplayed.sourceText,
					translatedText: options.initialDisplayed.translatedText,
					dictionaryFingerprint:
						options.initialDisplayed.dictionaryFingerprint ?? NO_DICTIONARY_RULES_FINGERPRINT,
				}
			: null,
	);
	const debounceTimerRef = useRef<number | null>(null);
	const waiterRef = useRef<DownloadWaiter | null>(null);
	const cycleRef = useRef(0);
	const deadlineRef = useRef(0);
	const scheduleDispatchRef = useRef<(delayMs: number) => void>(() => {});
	const restoredVersionRef = useRef(false);
	const swapSeedRef = useRef<DisplayedResult | null>(null);

	const clearDebounceTimer = useCallback(() => {
		if (debounceTimerRef.current !== null) {
			window.clearTimeout(debounceTimerRef.current);
			debounceTimerRef.current = null;
		}
	}, []);

	const publishDownloadProgress = useCallback((next: ModelDownloadProgress | null) => {
		if (downloadProgressEquals(downloadProgressRef.current, next)) {
			return;
		}

		downloadProgressRef.current = next;
		setDownloadProgress(next);
	}, []);

	const stopWaiter = useCallback(() => {
		const waiter = waiterRef.current;

		cycleRef.current += 1;
		publishDownloadProgress(null);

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
	}, [publishDownloadProgress]);

	const failWaiter = useCallback(
		(message: MessageKey) => {
			stopWaiter();

			if (!mountedRef.current) {
				return;
			}

			setStatus('error');
			setErrorKey(message);
		},
		[stopWaiter],
	);

	const invalidateActiveRequest = useCallback(() => {
		sequenceRef.current += 1;

		const active = activeRef.current;

		activeRef.current = null;
		setRequestInFlight(false);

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

				if (operation.totalBytes !== undefined) {
					entry.lastTotalBytes = operation.totalBytes;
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
			failWaiter(DOWNLOAD_ERROR_KEY);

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

		publishDownloadProgress(summarizeDownloadProgress(waiter));
		waiter.pollTimer = window.setTimeout(() => void runWaiterIteration(), WAITER_POLL_INTERVAL_MS);
	}, [backend, failWaiter, publishDownloadProgress, stopWaiter]);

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
				setErrorKey(UNKNOWN_MODEL_STATUS_KEY);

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
			setErrorKey(null);
			publishDownloadProgress({
				sourceLanguage,
				targetLanguage,
				downloadedBytes: 0,
			});

			waiter.watchdogTimer = window.setInterval(() => {
				const current = waiterRef.current;

				if (!current || current.cycleId !== cycleId) {
					return;
				}

				if (Date.now() - current.lastProgressAt > WAITER_STALL_TIMEOUT_MS) {
					failWaiter(DOWNLOAD_STALL_KEY);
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
					failWaiter(UNKNOWN_MODEL_STATUS_KEY);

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
							failWaiter(DOWNLOAD_ERROR_KEY);
						}
					});
			}

			waiter.pollTimer = window.setTimeout(() => void runWaiterIteration(), 0);
		},
		[
			backend,
			failWaiter,
			publishDownloadProgress,
			runWaiterIteration,
			scheduleIterationSoon,
			stopWaiter,
		],
	);

	const runRequest = useCallback(
		(desired: TranslationTuple) => {
			invalidateActiveRequest();

			const requestId = generateIdentifier();
			const sequence = sequenceRef.current;
			const payload: TranslationTextStartPayload = {
				sourceLanguage: desired.sourceLanguage,
				targetLanguage: desired.targetLanguage,
				text: desired.text,
			};

			activeRef.current = { requestId, sequence };
			setRequestInFlight(true);
			setStatus('translating');
			setErrorKey(null);
			setTranslatedText('');
			displayedRef.current = null;
			const persistenceEpoch = currentTextPersistenceEpoch();

			void backend
				.translateText(payload, requestId)
				.then(
					(result) => {
						if (
							!mountedRef.current ||
							activeRef.current?.requestId !== requestId ||
							sequenceRef.current !== sequence
						) {
							return;
						}

						const dictionaryFingerprint =
							result.dictionaryFingerprint ?? NO_DICTIONARY_RULES_FINGERPRINT;

						activeRef.current = null;
						setRequestInFlight(false);
						displayedRef.current = {
							...desired,
							translatedText: result.translatedText,
							dictionaryFingerprint,
						};
						setTranslatedText(result.translatedText);
						setStatus('idle');
						setErrorKey(null);
						void saveLastTextResult(
							{
								sourceLanguage: desired.sourceLanguage,
								targetLanguage: desired.targetLanguage,
								sourceText: desired.text,
								translatedText: result.translatedText,
								dictionaryFingerprint,
							},
							persistenceEpoch,
						).catch(() => undefined);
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
						setRequestInFlight(false);

						const missingModels = readMissingModels(error);

						if (missingModels !== null) {
							startWaiter(desired.sourceLanguage, desired.targetLanguage, missingModels);

							return;
						}

						setStatus('error');
						setErrorKey(translationErrorKey(error));
					},
				)
				.finally(() => {
					onRequestSettledRef.current?.();
				});
		},
		[backend, invalidateActiveRequest, startWaiter],
	);

	// A displayed answer belongs to the terminology rules that produced it, so keeping it is only
	// honest while the background still runs those rules. A version that cannot be read leaves the
	// answer alone: an unavailable dictionary layer must neither take a real result away nor spend a
	// request on a guess.
	const confirmDisplayedVersion = useCallback(
		(displayed: DisplayedResult, onStale: () => void) => {
			void withTimeout(backend.getDictionaryState(), DICTIONARY_STATE_TIMEOUT_MS).then((state) => {
				if (
					mountedRef.current &&
					enabledRef.current &&
					displayedRef.current === displayed &&
					tuplesEqual(displayed, desiredRef.current) &&
					state &&
					state.fingerprint !== displayed.dictionaryFingerprint
				) {
					onStale();
				}
			});
		},
		[backend],
	);

	// The memo already holds the answer for exactly the requested tuple, so it goes on screen at once
	// and the version check only decides whether it survives.
	const reuseDisplayed = useCallback(
		(displayed: DisplayedResult) => {
			setStatus('idle');
			setTranslatedText(displayed.translatedText);
			setErrorKey(null);

			confirmDisplayedVersion(displayed, () =>
				runRequest({
					sourceLanguage: displayed.sourceLanguage,
					targetLanguage: displayed.targetLanguage,
					text: displayed.text,
				}),
			);
		},
		[confirmDisplayedVersion, runRequest],
	);

	const seedSwappedText = useCallback((next: SwappedTextSeed) => {
		swapSeedRef.current = {
			...next,
			dictionaryFingerprint:
				displayedRef.current?.dictionaryFingerprint ?? NO_DICTIONARY_RULES_FINGERPRINT,
		};
	}, []);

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
			setErrorKey(null);
			displayedRef.current = null;

			return;
		}

		if (waiterRef.current) {
			setStatus('downloading');

			return;
		}

		const displayed = displayedRef.current;

		if (displayed && tuplesEqual(displayed, desired)) {
			reuseDisplayed(displayed);

			return;
		}

		runRequest(desired);
	}, [invalidateActiveRequest, reuseDisplayed, runRequest, stopWaiter]);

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

	useEffect(() => {
		onRequestSettledRef.current = options.onRequestSettled;
	});

	const retry = useCallback(() => {
		stopWaiter();
		invalidateActiveRequest();
		displayedRef.current = null;
		deadlineRef.current = Date.now();
		setTranslatedText('');
		setErrorKey(null);
		setStatus('translating');
		scheduleDispatch(0);
	}, [invalidateActiveRequest, scheduleDispatch, stopWaiter]);

	// The reopened popup shows the answer the previous session left behind, which the rules edited
	// since then may no longer produce, so its version is confirmed before it stays on screen.
	useEffect(() => {
		const restored = displayedRef.current;

		if (restored === null || restoredVersionRef.current) {
			return;
		}

		restoredVersionRef.current = true;

		confirmDisplayedVersion(restored, () => {
			// Any change to the text drops the restored answer and queues its own request, so a memo
			// that is no longer the displayed one must not add a second request for it.
			if (displayedRef.current !== restored) {
				return;
			}

			runRequest({
				sourceLanguage: restored.sourceLanguage,
				targetLanguage: restored.targetLanguage,
				text: restored.text,
			});
		});
	}, [confirmDisplayedVersion, runRequest]);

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
		setErrorKey(null);

		const swapSeed = swapSeedRef.current;

		swapSeedRef.current = null;

		desiredRef.current = inputsTuple;
		enabledRef.current = options.enabled;

		if (swapSeed !== null && options.enabled && tuplesEqual(swapSeed, inputsTuple)) {
			displayedRef.current = swapSeed;
			clearDebounceTimer();
			stopWaiter();
			reuseDisplayed(swapSeed);

			return;
		}

		setTranslatedText('');
		displayedRef.current = null;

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
		reuseDisplayed,
		scheduleDispatch,
		stopWaiter,
	]);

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
		statusMessage = t('text.translating');
	} else if (status === 'downloading') {
		statusMessage = t('text.downloading');
	} else if (status === 'error') {
		statusMessage = t(errorKey ?? 'error.generic');
		statusTone = 'error';
	}

	return {
		status,
		requestInFlight,
		translatedText,
		statusMessage,
		statusTone,
		downloadProgress,
		retry,
		seedSwappedText,
	};
}
