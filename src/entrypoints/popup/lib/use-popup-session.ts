import { useCallback, useEffect, useRef, useState } from 'react';

import { createPopupBackend } from './backend';
import { readStoredDefaultSourceLanguage, readStoredDefaultTargetLanguage } from './settings';
import type { PopupBackend } from './backend';

import type { CatalogPairStatus } from '@/shared/messaging';
import {
	clearLastTextResult,
	clearStoredText,
	DEFAULT_SOURCE_LANGUAGE,
	DEFAULT_TARGET_LANGUAGE,
	readStoredLastTextResult,
	readStoredSourceLanguage,
	readStoredSourceText,
	invalidateLastTextResult,
	readStoredTargetLanguage,
	saveLanguagePair,
	saveSourceText,
} from './preferences';

import {
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
	pairKey,
} from '@/shared/languages';
import type { LanguagePair } from '@/shared/languages';

const SOURCE_TEXT_SAVE_DEBOUNCE_MS = 300;
const HYDRATION_RETRY_DELAY_MS = 400;

export type PopupSession = {
	hydrated: boolean;
	hydrationError: boolean;
	retryHydration: () => void;
	languages: string[];
	languagePairs: LanguagePair[];
	pairStatuses: Record<string, CatalogPairStatus>;
	// The backend the session itself talks through, exposed because the menu sections need the same
	// one: a screen that builds its own would open a second channel to the background.
	backend: PopupBackend;
	sourceLanguage: string;
	targetLanguage: string;
	sourceText: string;
	setSourceText: (value: string) => void;
	clearTypedText: () => void;
	savedResult: (LanguagePair & { translatedText: string; dictionaryFingerprint: string }) | null;
	canSwap: boolean;
	setSourceLanguage: (value: string) => void;
	setTargetLanguage: (value: string) => void;
	swapLanguages: () => boolean;
	refreshPairStatuses: () => Promise<void>;
};

type ResolvedPair = { sourceLanguage: string; targetLanguage: string };

// Priority: the pair the user selected last, then the Defaults from Settings, then the
// first-run pair. The selected pair is only written by an explicit change, so a user who
// never picked a language keeps following the Defaults.
async function readInitialPair(): Promise<ResolvedPair> {
	const [storedSource, storedTarget, defaultSource, defaultTarget] = await Promise.all([
		readStoredSourceLanguage(),
		readStoredTargetLanguage(),
		readStoredDefaultSourceLanguage(),
		readStoredDefaultTargetLanguage(),
	]);

	return {
		sourceLanguage: storedSource ?? defaultSource ?? DEFAULT_SOURCE_LANGUAGE,
		targetLanguage: storedTarget ?? defaultTarget ?? DEFAULT_TARGET_LANGUAGE,
	};
}

function hasPair(pairs: readonly LanguagePair[], source: string, target: string): boolean {
	return pairs.some((pair) => pair.sourceLanguage === source && pair.targetLanguage === target);
}

function toStatusMap(statuses: readonly CatalogPairStatus[]): Record<string, CatalogPairStatus> {
	return Object.fromEntries(
		statuses.map((status) => [pairKey(status.sourceLanguage, status.targetLanguage), status]),
	);
}

function resolvePair(pairs: readonly LanguagePair[], source: string, target: string): ResolvedPair {
	if (pairs.length === 0) {
		return { sourceLanguage: source, targetLanguage: target };
	}

	const sources = buildSourceLanguageOptions(pairs).map((option) => option.value);
	const resolvedSource = sources.includes(source) ? source : (sources[0] ?? source);
	const targets = buildTargetLanguageOptions(pairs, resolvedSource).map((option) => option.value);
	const resolvedTarget = targets.includes(target) ? target : (targets[0] ?? target);

	return { sourceLanguage: resolvedSource, targetLanguage: resolvedTarget };
}

export function usePopupSession(backendOverride?: PopupBackend): PopupSession {
	const [backend] = useState(() => backendOverride ?? createPopupBackend());
	const [languages, setLanguages] = useState<string[]>([]);
	const [languagePairs, setLanguagePairs] = useState<LanguagePair[]>([]);
	const [sourceLanguage, setSourceLanguageState] = useState(DEFAULT_SOURCE_LANGUAGE);
	const [targetLanguage, setTargetLanguageState] = useState(DEFAULT_TARGET_LANGUAGE);
	const [sourceText, setSourceTextState] = useState('');
	const [savedResult, setSavedResultState] = useState<PopupSession['savedResult']>(null);
	const [pairStatuses, setPairStatuses] = useState<Record<string, CatalogPairStatus>>({});
	const [hydrated, setHydrated] = useState(false);
	const [hydrationError, setHydrationError] = useState(false);
	const [hydrationRetryToken, setHydrationRetryToken] = useState(0);
	const pairStatusesSequenceRef = useRef(0);
	const textSaveTimerRef = useRef<number | null>(null);
	const sourceTextRef = useRef('');
	const resultClearEpochRef = useRef<number | null>(null);

	useEffect(() => {
		sourceTextRef.current = sourceText;
	}, [sourceText]);

	const applyPair = useCallback((next: ResolvedPair) => {
		setSourceLanguageState(next.sourceLanguage);
		setTargetLanguageState(next.targetLanguage);
		void saveLanguagePair(next.sourceLanguage, next.targetLanguage).catch(() => undefined);
	}, []);

	const persistSourceText = useCallback((value: string) => {
		if (textSaveTimerRef.current !== null) {
			window.clearTimeout(textSaveTimerRef.current);
			textSaveTimerRef.current = null;
		}

		void saveSourceText(value).catch(() => undefined);

		const resultClearEpoch = resultClearEpochRef.current;
		if (resultClearEpoch !== null) {
			resultClearEpochRef.current = null;
			void clearLastTextResult(resultClearEpoch).catch(() => undefined);
		}
	}, []);
	const hydratedRef = useRef(false);

	const setSourceText = useCallback(
		(value: string) => {
			setSourceTextState(value);

			// Editing immediately invalidates in-flight result writes; storage cleanup
			// is coalesced with the debounced text save.
			resultClearEpochRef.current = invalidateLastTextResult();

			if (value === '') {
				if (textSaveTimerRef.current !== null) {
					window.clearTimeout(textSaveTimerRef.current);
					textSaveTimerRef.current = null;
				}

				persistSourceText('');

				return;
			}

			if (textSaveTimerRef.current !== null) {
				window.clearTimeout(textSaveTimerRef.current);
			}

			textSaveTimerRef.current = window.setTimeout(() => {
				textSaveTimerRef.current = null;
				persistSourceText(value);
			}, SOURCE_TEXT_SAVE_DEBOUNCE_MS);
		},
		[persistSourceText],
	);

	const clearTypedText = useCallback(() => {
		if (textSaveTimerRef.current !== null) {
			window.clearTimeout(textSaveTimerRef.current);
			textSaveTimerRef.current = null;
		}

		setSourceTextState('');

		// The ref is synced here, not only in the effect: the pagehide flush must
		// not write the cleared text back if the popup closes before the effect
		// runs.
		sourceTextRef.current = '';
		resultClearEpochRef.current = null;

		setSavedResultState(null);

		void clearStoredText().catch(() => undefined);
	}, []);

	useEffect(() => {
		let cancelled = false;
		let retryTimer: number | null = null;

		const runAttempt = (isRetry: boolean): void => {
			void (async () => {
				const [languages, initialPair, storedText, storedResult, statuses] = await Promise.all([
					backend.getLanguages(),
					readInitialPair(),
					readStoredSourceText(),
					readStoredLastTextResult(),
					backend.getPairStatuses().catch(() => null),
				]);

				if (cancelled) {
					return;
				}

				if (statuses !== null) {
					setPairStatuses(toStatusMap(statuses.statuses));
				}

				const resolved = resolvePair(
					languages.pairs,
					initialPair.sourceLanguage,
					initialPair.targetLanguage,
				);

				setLanguages(languages.languages);
				setLanguagePairs(languages.pairs);
				setSourceLanguageState(resolved.sourceLanguage);
				setTargetLanguageState(resolved.targetLanguage);
				setSourceTextState(storedText);

				// The stored result is only kept when it belongs to the resolved
				// language pair and the restored text; otherwise it is dropped and
				// the text is translated on the next edit.
				if (
					storedResult !== null &&
					storedResult.sourceLanguage === resolved.sourceLanguage &&
					storedResult.targetLanguage === resolved.targetLanguage &&
					storedResult.sourceText === storedText
				) {
					setSavedResultState({
						sourceLanguage: resolved.sourceLanguage,
						targetLanguage: resolved.targetLanguage,
						translatedText: storedResult.translatedText,
						dictionaryFingerprint: storedResult.dictionaryFingerprint,
					});
				}

				hydratedRef.current = true;
				setHydrationError(false);
				setHydrated(true);
			})().catch(() => {
				if (cancelled) {
					return;
				}

				// The background can be restarting while the popup opens: retry
				// once before surfacing the failure, so a transient delivery
				// failure does not leave an uninitialized body.
				if (!isRetry) {
					retryTimer = window.setTimeout(() => {
						retryTimer = null;
						runAttempt(true);
					}, HYDRATION_RETRY_DELAY_MS);

					return;
				}

				hydratedRef.current = true;
				setHydrationError(true);
				setHydrated(true);
			});
		};

		runAttempt(false);

		return () => {
			cancelled = true;

			if (retryTimer !== null) {
				window.clearTimeout(retryTimer);
			}
		};
	}, [backend, hydrationRetryToken]);

	const refreshPairStatuses = useCallback(() => {
		const sequence = ++pairStatusesSequenceRef.current;

		return backend
			.getPairStatuses()
			.then((result) => {
				if (sequence === pairStatusesSequenceRef.current) {
					setPairStatuses(toStatusMap(result.statuses));
				}
			})
			.catch(() => undefined);
	}, [backend]);

	// Model installs and removals arrive as background events; the readiness
	// map is refreshed so the picker badges reflect the new state.
	useEffect(() => {
		if (!hydrated) {
			return;
		}

		return backend.onModelStatusChanged(() => {
			void refreshPairStatuses();
		});
	}, [backend, hydrated, refreshPairStatuses]);

	// The popup can close before the debounced save fires, so pending text is
	// flushed on unload; storage writes are best-effort.
	useEffect(() => {
		const flushPendingText = () => {
			// Before hydration completes the stored text must not be overwritten
			// with the empty initial state (StrictMode runs this cleanup too).
			if (!hydratedRef.current) {
				return;
			}

			persistSourceText(sourceTextRef.current);
		};

		window.addEventListener('pagehide', flushPendingText);

		return () => {
			window.removeEventListener('pagehide', flushPendingText);
			flushPendingText();
		};
	}, [persistSourceText]);

	const canSwap = hasPair(languagePairs, targetLanguage, sourceLanguage);

	const setSourceLanguage = useCallback(
		(value: string) => {
			applyPair(resolvePair(languagePairs, value, targetLanguage));
		},
		[applyPair, languagePairs, targetLanguage],
	);

	const setTargetLanguage = useCallback(
		(value: string) => {
			applyPair(resolvePair(languagePairs, sourceLanguage, value));
		},
		[applyPair, languagePairs, sourceLanguage],
	);

	const swapLanguages = useCallback((): boolean => {
		if (!hasPair(languagePairs, targetLanguage, sourceLanguage)) {
			return false;
		}

		applyPair({ sourceLanguage: targetLanguage, targetLanguage: sourceLanguage });

		return true;
	}, [applyPair, languagePairs, sourceLanguage, targetLanguage]);

	return {
		hydrated,
		hydrationError,
		retryHydration: () => {
			setHydrationError(false);
			setHydrationRetryToken((token) => token + 1);
		},
		languages,
		languagePairs,
		pairStatuses,
		backend,
		sourceLanguage,
		targetLanguage,
		sourceText,
		setSourceText,
		clearTypedText,
		savedResult,
		canSwap,
		setSourceLanguage,
		setTargetLanguage,
		swapLanguages,
		refreshPairStatuses,
	};
}
