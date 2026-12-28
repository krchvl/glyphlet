import { useCallback, useEffect, useRef, useState } from 'react';

import {
	applyTheme,
	readStoredDefaultTargetLanguage,
	readStoredDefaultSourceLanguage,
	readStoredInterfaceLanguage,
	readStoredTheme,
	saveDefaultSourceLanguage,
	saveDefaultTargetLanguage,
	saveInterfaceLanguage,
	saveTheme,
} from './settings';
import type { ThemePreference } from './settings';
import type { DefaultLanguages } from '@/shared/settings';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';

export type PopupSettings = {
	theme: ThemePreference;
	setTheme: (theme: ThemePreference) => void;
	interfaceLanguage: InterfaceLanguagePreference;
	setInterfaceLanguage: (preference: InterfaceLanguagePreference) => void;
	defaultSourceLanguage: string | null;
	setDefaultSourceLanguage: (value: string) => void;
	defaultTargetLanguage: string | null;
	setDefaultTargetLanguage: (value: string) => void;
};

export type LanguageDefaultSide = keyof DefaultLanguages;

export function usePopupSettings(): PopupSettings {
	const [theme, setThemeState] = useState<ThemePreference>('system');
	const [interfaceLanguage, setInterfaceLanguageState] =
		useState<InterfaceLanguagePreference>('system');
	const [defaultSourceLanguage, setDefaultSourceLanguageState] = useState<string | null>(null);
	const [defaultTargetLanguage, setDefaultTargetLanguageState] = useState<string | null>(null);

	// Fields the user already changed during this popup session: the initial
	// storage reads must not overwrite them when they resolve after the change.
	const touchedFieldsRef = useRef(
		new Set<'theme' | 'interfaceLanguage' | 'defaultTargetLanguage' | 'defaultSourceLanguage'>(),
	);

	useEffect(() => {
		let cancelled = false;

		void readStoredTheme()
			.then((stored) => {
				if (!cancelled && !touchedFieldsRef.current.has('theme')) {
					setThemeState(stored);
				}
			})
			.catch(() => undefined);

		void readStoredInterfaceLanguage()
			.then((stored) => {
				if (!cancelled && !touchedFieldsRef.current.has('interfaceLanguage')) {
					setInterfaceLanguageState(stored);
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

		void readStoredDefaultSourceLanguage()
			.then((stored) => {
				if (!cancelled && !touchedFieldsRef.current.has('defaultSourceLanguage')) {
					setDefaultSourceLanguageState(stored);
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

	const setInterfaceLanguage = useCallback((next: InterfaceLanguagePreference) => {
		touchedFieldsRef.current.add('interfaceLanguage');
		setInterfaceLanguageState(next);
		void saveInterfaceLanguage(next).catch(() => undefined);
	}, []);

	const setDefaultTargetLanguage = useCallback((value: string) => {
		touchedFieldsRef.current.add('defaultTargetLanguage');
		setDefaultTargetLanguageState(value);
		void saveDefaultTargetLanguage(value).catch(() => undefined);
	}, []);

	const setDefaultSourceLanguage = useCallback((value: string) => {
		touchedFieldsRef.current.add('defaultSourceLanguage');
		setDefaultSourceLanguageState(value);
		void saveDefaultSourceLanguage(value).catch(() => undefined);
	}, []);

	return {
		theme,
		setTheme,
		interfaceLanguage,
		setInterfaceLanguage,
		defaultSourceLanguage,
		setDefaultSourceLanguage,
		defaultTargetLanguage,
		setDefaultTargetLanguage,
	};
}
