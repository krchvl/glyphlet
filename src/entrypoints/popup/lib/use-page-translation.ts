import { useCallback, useEffect, useRef, useState } from 'react';

import { createPopupBackend, describeMissingModels, describePageError } from './backend';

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
const TARGET_LANGUAGE_STORAGE_KEY = 'translation:targetLanguage';
const DEFAULT_TARGET_LANGUAGE = 'en';

export function usePageTranslation(): UsePageTranslationResult {
	const [backend] = useState(createPopupBackend);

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

	useEffect(() => {
		let cancelled = false;
		const sequence = ++sequenceRef.current;

		async function initialize() {
			const [languages, storedTarget] = await Promise.all([
				backend.getLanguages(),
				readStoredTargetLanguage(),
			]);

			if (cancelled || sequence !== sequenceRef.current) {
				return;
			}

			setLanguagePairs(languages.pairs);
			setTargetLanguage(storedTarget);
			await refreshState();
			setLoading(false);
		}

		void initialize().catch(() => {
			if (!cancelled) {
				setLoading(false);
			}
		});

		const onTabChanged = () => {
			void refreshState();
		};

		browser.tabs.onActivated.addListener(onTabChanged);
		browser.tabs.onRemoved.addListener(onTabChanged);

		return () => {
			cancelled = true;
			browser.tabs.onActivated.removeListener(onTabChanged);
			browser.tabs.onRemoved.removeListener(onTabChanged);
		};
	}, [backend, refreshState]);

	const snapshotState = snapshot?.state ?? null;

	// Poll while an operation runs: the content controller exposes no push
	// subscription, so the popup refreshes the snapshot on an interval.
	useEffect(() => {
		const active = snapshotState === 'translating' || snapshotState === 'restoring';

		if (!active) {
			return;
		}

		const interval = window.setInterval(() => void refreshState(), STATE_POLL_INTERVAL_MS);

		return () => window.clearInterval(interval);
	}, [snapshotState, refreshState]);

	const restartAfterLanguageChange = useCallback(() => {
		if (snapshotState === 'translating') {
			void backend.cancelPage(expectedTabId ?? undefined).then(() => refreshState());
		}
	}, [backend, expectedTabId, refreshState, snapshotState]);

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

		setSourceLanguageState(nextSource);
		setTargetLanguageState(sourceLanguage);
		void saveTargetLanguage(nextSource);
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

				if (!result.started && result.missingModels) {
					setMissingModels(result.missingModels);

					for (const model of result.missingModels) {
						if (model.status === 'not_installed') {
							void backend.downloadModel(model.modelId).catch(() => undefined);
						}
					}
				}
			} finally {
				setBusy(false);
			}
		})();
	}, [backend, expectedTabId, sourceLanguage, targetLanguage]);

	// A failed model download becomes a visible error; completed downloads
	// continue the translation the user already requested.
	useEffect(() => {
		const offCompleted = backend.onModelDownloadCompleted((payload) => {
			setMissingModels((current) => current.filter((model) => model.modelId !== payload.modelId));
		});
		const offFailed = backend.onModelDownloadFailed((payload) => {
			setMissingModels((current) => current.filter((model) => model.modelId !== payload.modelId));
			setError('The translation model download failed. Try again.');
		});

		return () => {
			offCompleted();
			offFailed();
		};
	}, [backend]);

	const cancel = useCallback(() => {
		void (async () => {
			setBusy(true);

			try {
				await backend.cancelPage(expectedTabId ?? undefined);
				await refreshState();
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

	const phase = derivePhase(snapshot, loading, missingModels, busy);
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
): PagePhase {
	if (loading) {
		return 'loading';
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
		return describePageError(snapshot.error);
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

async function readStoredTargetLanguage(): Promise<string> {
	const stored = await browser.storage.local.get(TARGET_LANGUAGE_STORAGE_KEY);
	const value = stored[TARGET_LANGUAGE_STORAGE_KEY];

	return typeof value === 'string' && value.length > 0 ? value : DEFAULT_TARGET_LANGUAGE;
}

async function saveTargetLanguage(value: string): Promise<void> {
	await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: value });
}
