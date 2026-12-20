import { useCallback, useEffect, useRef, useState } from 'react';

import { createPopupBackend, describeMissingModels, describeTranslationError } from './backend';
import type { PopupBackend } from './backend';
import {
	DEFAULT_TARGET_LANGUAGE,
	readStoredTargetLanguage,
	saveTargetLanguage,
} from './preferences';

import { AUTO_SOURCE } from '@/shared/languages';
import type { LanguagePair } from '@/shared/languages';
import type { PageModelStatus, PageStateSnapshot } from '@/shared/messaging';

export type PagePhase =
	| 'loading'
	| 'unsupported-page'
	| 'ready'
	| 'downloading'
	| 'translating'
	| 'translated'
	| 'partial'
	| 'restoring'
	| 'error';

export type UsePageTranslationResult = {
	loading: boolean;
	sourceLanguage: string;
	targetLanguage: string;
	languagePairs: LanguagePair[];
	setSourceLanguage: (value: string) => void;
	setTargetLanguage: (value: string) => void;
	swapLanguages: () => void;
	phase: PagePhase;
	snapshot: PageStateSnapshot | null;
	statusMessage: string | null;
	start: () => void;
	cancel: () => void;
	restore: () => void;
};

const STATE_POLL_INTERVAL_MS = 500;

export function usePageTranslation(backendOverride?: PopupBackend): UsePageTranslationResult {
	const [backend] = useState(() => backendOverride ?? createPopupBackend());

	const [loading, setLoading] = useState(true);
	const [languagePairs, setLanguagePairs] = useState<LanguagePair[]>([]);
	const [sourceLanguage, setSourceLanguageState] = useState(AUTO_SOURCE);
	const [targetLanguage, setTargetLanguageState] = useState(DEFAULT_TARGET_LANGUAGE);
	const [snapshot, setSnapshot] = useState<PageStateSnapshot | null>(null);
	const [expectedTabId, setExpectedTabId] = useState<number | null>(null);
	const [missingModels, setMissingModels] = useState<PageModelStatus[]>([]);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const sequenceRef = useRef(0);
	const prepareSequenceRef = useRef(0);
	const pendingStartRef = useRef(false);
	const missingModelsRef = useRef<PageModelStatus[]>([]);

	const trackMissingModels = useCallback((models: PageModelStatus[]) => {
		missingModelsRef.current = models;
		setMissingModels(models);
	}, []);

	const applyStateResponse = useCallback(
		(result: { state: PageStateSnapshot | null; tabId: number | null }) => {
			setSnapshot(result.state);
			setExpectedTabId(result.tabId);
		},
		[],
	);

	const refreshState = useCallback(async () => {
		const sequence = ++sequenceRef.current;
		const result = await backend.getPageState();

		if (sequence !== sequenceRef.current) {
			return;
		}

		applyStateResponse(result);
	}, [backend, applyStateResponse]);

	// Restores the download phase after the popup reopens while a model
	// download started by an earlier popup session is still running, and
	// resumes the requested translation once every model reports ready.
	const refreshPrepare = useCallback(
		async (source: string, target: string) => {
			const sequence = ++prepareSequenceRef.current;

			let missing: PageModelStatus[];

			try {
				const result = await backend.preparePage({
					sourceLanguage: source,
					targetLanguage: target,
				});

				missing = (result.missingModels ?? []).filter((model) => model.status === 'downloading');
			} catch {
				return;
			}

			if (sequence !== prepareSequenceRef.current) {
				return;
			}

			trackMissingModels(missing);

			if (missing.length === 0 && pendingStartRef.current) {
				pendingStartRef.current = false;
				startRef.current();
			}
		},
		[backend],
	);

	const languagePairRef = useRef({ sourceLanguage, targetLanguage });

	useEffect(() => {
		languagePairRef.current = { sourceLanguage, targetLanguage };
	}, [sourceLanguage, targetLanguage]);

	useEffect(() => {
		let cancelled = false;
		const sequence = ++sequenceRef.current;

		async function initialize() {
			const [languages, storedTarget] = await Promise.all([
				backend.getLanguages(),
				readStoredTargetLanguage(),
			]);
			const targetLanguage = storedTarget ?? DEFAULT_TARGET_LANGUAGE;

			if (cancelled || sequence !== sequenceRef.current) {
				return;
			}

			setLanguagePairs(languages.pairs);
			setTargetLanguage(targetLanguage);
			await Promise.all([refreshState(), refreshPrepare(AUTO_SOURCE, targetLanguage)]);
			setLoading(false);
		}

		void initialize().catch(() => {
			if (!cancelled) {
				setLoading(false);
			}
		});

		const onTabChanged = () => {
			const pair = languagePairRef.current;

			void refreshState().catch(() => undefined);
			void refreshPrepare(pair.sourceLanguage, pair.targetLanguage);
		};

		browser.tabs.onActivated.addListener(onTabChanged);
		browser.tabs.onRemoved.addListener(onTabChanged);

		return () => {
			cancelled = true;
			browser.tabs.onActivated.removeListener(onTabChanged);
			browser.tabs.onRemoved.removeListener(onTabChanged);
		};
	}, [backend, refreshState, refreshPrepare]);

	const snapshotState = snapshot?.state ?? null;

	// Poll while an operation runs: the content controller exposes no push
	// subscription, so the popup refreshes the snapshot on an interval.
	useEffect(() => {
		const active = snapshotState === 'translating' || snapshotState === 'restoring';

		if (!active) {
			return;
		}

		const interval = window.setInterval(
			() => void refreshState().catch(() => undefined),
			STATE_POLL_INTERVAL_MS,
		);

		return () => window.clearInterval(interval);
	}, [snapshotState, refreshState]);

	// The completed event can arrive before the background has released the
	// download, so readiness is confirmed through the side-effect-free preflight
	// instead of assuming the event means the model is usable.
	useEffect(() => {
		if (missingModels.length === 0) {
			return;
		}

		const interval = window.setInterval(() => {
			const pair = languagePairRef.current;

			void refreshPrepare(pair.sourceLanguage, pair.targetLanguage);
		}, STATE_POLL_INTERVAL_MS);

		return () => window.clearInterval(interval);
	}, [missingModels.length, refreshPrepare]);

	const restartAfterLanguageChange = useCallback(() => {
		trackMissingModels([]);
		setError(null);
		pendingStartRef.current = false;

		if (snapshotState === 'translating') {
			void backend
				.cancelPage(expectedTabId ?? undefined)
				.then(() => refreshState())
				.catch(() => undefined);
		}
	}, [backend, expectedTabId, refreshState, snapshotState, trackMissingModels]);

	const setSourceLanguage = useCallback(
		(value: string) => {
			setSourceLanguageState(value);
			restartAfterLanguageChange();
		},
		[restartAfterLanguageChange],
	);

	const setTargetLanguage = useCallback(
		(value: string) => {
			setTargetLanguageState(value);
			void saveTargetLanguage(value);
			restartAfterLanguageChange();
		},
		[restartAfterLanguageChange],
	);

	const swapLanguages = useCallback(() => {
		if (sourceLanguage === AUTO_SOURCE) {
			return;
		}

		const nextSource = targetLanguage;
		const nextTarget = sourceLanguage;

		setSourceLanguageState(nextSource);
		setTargetLanguageState(nextTarget);
		void saveTargetLanguage(nextTarget);
		restartAfterLanguageChange();
	}, [sourceLanguage, targetLanguage, restartAfterLanguageChange]);

	const start = useCallback(() => {
		void (async () => {
			setBusy(true);
			setError(null);

			try {
				const result = await backend.startPage({
					sourceLanguage,
					targetLanguage,
					expectedTabId: expectedTabId ?? undefined,
				});

				setExpectedTabId(result.tabId);

				if (result.state) {
					setSnapshot(result.state);
				}

				if (!result.started && result.reason === 'tab-changed') {
					await refreshState();
				}

				if (!result.started && result.missingModels) {
					trackMissingModels(
						result.missingModels.map((model) => ({
							modelId: model.modelId,
							status: 'downloading',
							operationId: model.operationId,
						})),
					);
					pendingStartRef.current = true;

					for (const model of result.missingModels) {
						if (model.status !== 'downloading') {
							void backend.downloadModel(model.modelId).catch(() => {
								pendingStartRef.current = false;
								setError('The translation model download failed. Try again.');
							});
						}
					}
				} else {
					pendingStartRef.current = false;
				}
			} catch (cause) {
				pendingStartRef.current = false;
				setError(describeTranslationError(cause));
			} finally {
				setBusy(false);
			}
		})();
	}, [backend, expectedTabId, sourceLanguage, targetLanguage, trackMissingModels]);

	const startRef = useRef(start);
	useEffect(() => {
		startRef.current = start;
	}, [start]);

	// A failed model download becomes a visible error; a completed one only
	// triggers the readiness check, because the download may still be settling.
	// Only the downloads of the pending page pair are observed: an unrelated
	// model finishing must not reset the pending start.
	const isAwaitedDownload = (event: { modelId: string; operationId: string }): boolean =>
		missingModelsRef.current.some(
			(model) =>
				model.modelId === event.modelId &&
				(model.operationId === undefined || model.operationId === event.operationId),
		);

	useEffect(() => {
		const offCompleted = backend.onModelDownloadCompleted((event) => {
			if (!isAwaitedDownload(event)) {
				return;
			}

			const pair = languagePairRef.current;

			void refreshPrepare(pair.sourceLanguage, pair.targetLanguage);
		});
		const offFailed = backend.onModelDownloadFailed((event) => {
			if (!isAwaitedDownload(event)) {
				return;
			}

			pendingStartRef.current = false;
			setError('The translation model download failed. Try again.');

			const pair = languagePairRef.current;

			void refreshPrepare(pair.sourceLanguage, pair.targetLanguage);
		});

		return () => {
			offCompleted();
			offFailed();
		};
	}, [backend, refreshPrepare]);

	const cancel = useCallback(() => {
		void (async () => {
			setBusy(true);

			try {
				await backend.cancelPage(expectedTabId ?? undefined);
				await refreshState();
			} catch (cause) {
				setError(describeTranslationError(cause));
			} finally {
				setBusy(false);
			}
		})();
	}, [backend, expectedTabId, refreshState]);

	const restore = useCallback(() => {
		void (async () => {
			setBusy(true);

			try {
				await backend.restorePage(expectedTabId ?? undefined);
				await refreshState();
			} catch (cause) {
				setSnapshot((current) =>
					current === null
						? current
						: {
								...current,
								state: 'error',
								error: { code: readErrorCode(cause), details: readErrorDetails(cause) },
							},
				);
			} finally {
				setBusy(false);
			}
		})();
	}, [backend, expectedTabId, refreshState]);

	const phase = derivePhase(snapshot, loading, missingModels, busy, error);
	const statusMessage = deriveStatusMessage(snapshot, phase, missingModels, error);

	return {
		loading,
		sourceLanguage,
		targetLanguage,
		languagePairs,
		setSourceLanguage,
		setTargetLanguage,
		swapLanguages,
		phase,
		snapshot,
		statusMessage,
		start,
		cancel,
		restore,
	};
}

function derivePhase(
	snapshot: PageStateSnapshot | null,
	loading: boolean,
	missingModels: PageModelStatus[],
	busy: boolean,
	error: string | null,
): PagePhase {
	if (loading) {
		return 'loading';
	}

	if (error !== null) {
		return 'error';
	}

	if (missingModels.length > 0) {
		return 'downloading';
	}

	if (snapshot === null) {
		return 'unsupported-page';
	}

	if (snapshot.state === 'error') {
		return 'error';
	}

	if (busy) {
		return snapshot.state === 'restoring' ? 'restoring' : 'translating';
	}

	switch (snapshot.state) {
		case 'translating':
			return 'translating';
		case 'restoring':
			return 'restoring';
		case 'translated':
			return 'translated';
		case 'partially_translated':
			return 'partial';
		default:
			return 'ready';
	}
}

function deriveStatusMessage(
	snapshot: PageStateSnapshot | null,
	phase: PagePhase,
	missingModels: PageModelStatus[],
	error: string | null,
): string | null {
	if (phase === 'unsupported-page') {
		return "This page can't be translated.";
	}

	if (phase === 'downloading') {
		return describeMissingModels(missingModels) ?? 'Downloading the translation model…';
	}

	if (error !== null) {
		return error;
	}

	if (phase === 'error' && snapshot?.error) {
		return describeTranslationError(snapshot.error);
	}

	if (phase === 'partial' && snapshot) {
		const unprocessed = snapshot.counts.failed + snapshot.counts.skipped + snapshot.counts.deferred;

		return unprocessed > 0 ? 'Some parts of the page could not be translated.' : null;
	}

	return null;
}

function readErrorCode(error: unknown): string {
	if (typeof error === 'object' && error !== null && 'code' in error) {
		const value = (error as { code?: unknown }).code;

		return typeof value === 'string' ? value : 'INTERNAL_ERROR';
	}

	return 'INTERNAL_ERROR';
}

function readErrorDetails(error: unknown): unknown {
	if (typeof error === 'object' && error !== null && 'details' in error) {
		return (error as { details?: unknown }).details;
	}

	return undefined;
}
