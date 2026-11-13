import { useCallback, useEffect, useState } from 'react';

import { createPopupBackend } from './backend';
import type { PopupBackend } from './backend';
import {
	DEFAULT_TARGET_LANGUAGE,
	readStoredTargetLanguage,
	saveTargetLanguage,
} from './preferences';

import { AUTO_SOURCE } from '@/shared/languages';
import type { LanguagePair } from '@/shared/languages';

export type UseLanguagePairResult = {
	languagePairs: LanguagePair[];
	sourceLanguage: string;
	targetLanguage: string;
	setSourceLanguage: (value: string) => void;
	setTargetLanguage: (value: string) => void;
	swapLanguages: () => void;
};

export function useLanguagePair(backendOverride?: PopupBackend): UseLanguagePairResult {
	const [backend] = useState(() => backendOverride ?? createPopupBackend());
	const [languagePairs, setLanguagePairs] = useState<LanguagePair[]>([]);
	const [sourceLanguage, setSourceLanguage] = useState(AUTO_SOURCE);
	const [targetLanguage, setTargetLanguage] = useState(DEFAULT_TARGET_LANGUAGE);

	useEffect(() => {
		let cancelled = false;

		async function load() {
			const [languages, storedTarget] = await Promise.all([
				backend.getLanguages(),
				readStoredTargetLanguage(),
			]);

			if (cancelled) {
				return;
			}

			setLanguagePairs(languages.pairs);
			setTargetLanguage(storedTarget);
		}

		void load().catch(() => undefined);

		return () => {
			cancelled = true;
		};
	}, [backend]);

	const changeTargetLanguage = useCallback((value: string) => {
		setTargetLanguage(value);
		void saveTargetLanguage(value).catch(() => undefined);
	}, []);

	const swapLanguages = useCallback(() => {
		if (sourceLanguage === AUTO_SOURCE) {
			return;
		}

		setSourceLanguage(targetLanguage);
		changeTargetLanguage(sourceLanguage);
	}, [changeTargetLanguage, sourceLanguage, targetLanguage]);

	return {
		languagePairs,
		sourceLanguage,
		targetLanguage,
		setSourceLanguage,
		setTargetLanguage: changeTargetLanguage,
		swapLanguages,
	};
}
