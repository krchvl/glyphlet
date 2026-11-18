import { useCallback, useEffect, useState } from 'react';

import {
	applyTheme,
	readStoredDefaultTargetLanguage,
	readStoredTheme,
	saveDefaultTargetLanguage,
	saveTheme,
} from './settings';
import type { ThemePreference } from './settings';

export type PopupSettings = {
	theme: ThemePreference;
	setTheme: (theme: ThemePreference) => void;
	defaultTargetLanguage: string | null;
	setDefaultTargetLanguage: (value: string) => void;
};

export function usePopupSettings(): PopupSettings {
	const [theme, setThemeState] = useState<ThemePreference>('system');
	const [defaultTargetLanguage, setDefaultTargetLanguageState] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;

		void readStoredTheme()
			.then((stored) => {
				if (!cancelled) {
					setThemeState(stored);
				}
			})
			.catch(() => undefined);

		void readStoredDefaultTargetLanguage()
			.then((stored) => {
				if (!cancelled) {
					setDefaultTargetLanguageState(stored);
				}
			})
			.catch(() => undefined);

		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		const media = window.matchMedia('(prefers-color-scheme: dark)');
		const apply = () => {
			applyTheme(theme);
		};

		apply();

		if (theme !== 'system') {
			return;
		}

		media.addEventListener('change', apply);

		return () => media.removeEventListener('change', apply);
	}, [theme]);

	const setTheme = useCallback((next: ThemePreference) => {
		setThemeState(next);
		void saveTheme(next).catch(() => undefined);
	}, []);

	const setDefaultTargetLanguage = useCallback((value: string) => {
		setDefaultTargetLanguageState(value);
		void saveDefaultTargetLanguage(value).catch(() => undefined);
	}, []);

	return { theme, setTheme, defaultTargetLanguage, setDefaultTargetLanguage };
}
