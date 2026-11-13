import { useCallback, useEffect, useState } from 'react';

import { createPopupBackend } from './backend';
import type { PopupBackend } from './backend';
import {
	DEFAULT_SOURCE_LANGUAGE,
	DEFAULT_TARGET_LANGUAGE,
	readStoredSourceLanguage,
	readStoredTargetLanguage,
	saveLanguagePair,
} from './preferences';

import { buildSourceLanguageOptions, buildTargetLanguageOptions } from '@/shared/languages';
import type { LanguagePair } from '@/shared/languages';

export type UseLanguagePairResult = {
	languagePairs: LanguagePair[];
	hydrated: boolean;
	sourceLanguage: string;
	targetLanguage: string;
	canSwap: boolean;
	setSourceLanguage: (value: string) => void;
	setTargetLanguage: (value: string) => void;
	swapLanguages: () => boolean;
};

type ResolvedPair = { sourceLanguage: string; targetLanguage: string };

function hasPair(pairs: readonly LanguagePair[], source: string, target: string): boolean {
	return pairs.some((pair) => pair.sourceLanguage === source && pair.targetLanguage === target);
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

export function useLanguagePair(backendOverride?: PopupBackend): UseLanguagePairResult {
	const [backend] = useState(() => backendOverride ?? createPopupBackend());
	const [languagePairs, setLanguagePairs] = useState<LanguagePair[]>([]);
	const [hydrated, setHydrated] = useState(false);
	const [sourceLanguage, setSourceLanguageState] = useState(DEFAULT_SOURCE_LANGUAGE);
	const [targetLanguage, setTargetLanguageState] = useState(DEFAULT_TARGET_LANGUAGE);

	useEffect(() => {
		let cancelled = false;

		async function load() {
			const [languages, storedSource, storedTarget] = await Promise.all([
				backend.getLanguages(),
				readStoredSourceLanguage(),
				readStoredTargetLanguage(),
			]);

			if (cancelled) {
				return;
			}

			const resolved = resolvePair(languages.pairs, storedSource, storedTarget);

			setLanguagePairs(languages.pairs);
			setSourceLanguageState(resolved.sourceLanguage);
			setTargetLanguageState(resolved.targetLanguage);
			setHydrated(true);
		}

		void load().catch(() => {
			if (!cancelled) {
				setHydrated(true);
			}
		});

		return () => {
			cancelled = true;
		};
	}, [backend]);

	const applyPair = useCallback((next: ResolvedPair) => {
		setSourceLanguageState(next.sourceLanguage);
		setTargetLanguageState(next.targetLanguage);
		void saveLanguagePair(next.sourceLanguage, next.targetLanguage).catch(() => undefined);
	}, []);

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

	const canSwap = hasPair(languagePairs, targetLanguage, sourceLanguage);

	const swapLanguages = useCallback((): boolean => {
		if (!hasPair(languagePairs, targetLanguage, sourceLanguage)) {
			return false;
		}

		applyPair({ sourceLanguage: targetLanguage, targetLanguage: sourceLanguage });

		return true;
	}, [applyPair, languagePairs, sourceLanguage, targetLanguage]);

	return {
		languagePairs,
		hydrated,
		sourceLanguage,
		targetLanguage,
		canSwap,
		setSourceLanguage,
		setTargetLanguage,
		swapLanguages,
	};
}
