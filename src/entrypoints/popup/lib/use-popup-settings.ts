import { useCallback, useEffect, useRef, useState } from 'react';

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

	// Fields the user already changed during this popup session: the initial
	// storage reads must not overwrite them when they resolve after the change.
	const touchedFieldsRef = useRef(new Set<'theme' | 'defaultTargetLanguage'>());

	useEffect(() => {
		let cancelled = false;

		void readStoredTheme()
			.then((stored) => {
				if (!cancelled && !touchedFieldsRef.current.has('theme')) {
					setThemeState(stored);
				}
			})
			.catch(() => undefined);

		void readStoredDefaultTargetLanguage()
			.then((stored) => {
				if (!cancelled && !touchedFieldsRef.current.has('defaultTargetLanguage')) {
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
		touchedFieldsRef.current.add('theme');
		setThemeState(next);
		void saveTheme(next).catch(() => undefined);
	}, []);

	const setDefaultTargetLanguage = useCallback((value: string) => {
		touchedFieldsRef.current.add('defaultTargetLanguage');
		setDefaultTargetLanguageState(value);
		void saveDefaultTargetLanguage(value).catch(() => undefined);
	}, []);

	return { theme, setTheme, defaultTargetLanguage, setDefaultTargetLanguage };
}
