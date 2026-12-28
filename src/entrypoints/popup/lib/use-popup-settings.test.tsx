// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { INTERFACE_LANGUAGE_STORAGE_KEY, THEME_STORAGE_KEY } from '@/shared/settings';
import { usePopupSettings } from './use-popup-settings';

describe('usePopupSettings', () => {
	beforeEach(() => {
		window.matchMedia ??= ((query: string) =>
			({
				matches: false,
				media: query,
				addEventListener: () => {},
				removeEventListener: () => {},
			}) as unknown as MediaQueryList) as typeof window.matchMedia;
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('keeps a user-changed theme when the initial storage read resolves late', async () => {
		await browser.storage.local.set({ [THEME_STORAGE_KEY]: 'light' });

		let releaseGet: () => void = () => {};
		const getGate = new Promise<void>((resolve) => {
			releaseGet = resolve;
		});
		const baseGet = browser.storage.local.get.bind(browser.storage.local);
		let gateArmed = true;

		vi.spyOn(browser.storage.local, 'get').mockImplementation(async (keys) => {
			if (gateArmed) {
				gateArmed = false;
				await getGate;
			}

			return baseGet(keys as never);
		});

		const { result } = renderHook(() => usePopupSettings());

		act(() => {
			result.current.setTheme('dark');
		});

		expect(result.current.theme).toBe('dark');

		await act(async () => {
			releaseGet();
		});

		expect(result.current.theme).toBe('dark');

		vi.restoreAllMocks();
	});

	it('applies the stored theme when the user has not changed anything', async () => {
		await browser.storage.local.set({ [THEME_STORAGE_KEY]: 'dark' });

		const { result } = renderHook(() => usePopupSettings());

		await act(async () => {
			await Promise.resolve();
		});

		expect(result.current.theme).toBe('dark');
	});

	it('keeps a user-changed default target language when its read resolves late', async () => {
		await browser.storage.local.set({ 'settings:defaultTargetLanguage': 'de' });

		let releaseGet: () => void = () => {};
		const getGate = new Promise<void>((resolve) => {
			releaseGet = resolve;
		});
		const baseGet = browser.storage.local.get.bind(browser.storage.local);
		let gateArmed = true;

		vi.spyOn(browser.storage.local, 'get').mockImplementation(async (keys) => {
			if (gateArmed) {
				gateArmed = false;
				await getGate;
			}

			return baseGet(keys as never);
		});

		const { result } = renderHook(() => usePopupSettings());

		act(() => {
			result.current.setDefaultTargetLanguage('fr');
		});

		await act(async () => {
			releaseGet();
		});

		expect(result.current.defaultTargetLanguage).toBe('fr');

		vi.restoreAllMocks();
	});

	it('reads and persists the default source language', async () => {
		await browser.storage.local.set({ 'settings:defaultSourceLanguage': 'de' });

		const { result } = renderHook(() => usePopupSettings());

		await act(async () => {
			await Promise.resolve();
		});

		expect(result.current.defaultSourceLanguage).toBe('de');

		await act(async () => {
			result.current.setDefaultSourceLanguage('fr');
			await Promise.resolve();
		});

		expect(result.current.defaultSourceLanguage).toBe('fr');

		const stored = await browser.storage.local.get('settings:defaultSourceLanguage');

		expect(stored['settings:defaultSourceLanguage']).toBe('fr');
	});

	it('reads and persists the interface language', async () => {
		await browser.storage.local.set({ [INTERFACE_LANGUAGE_STORAGE_KEY]: 'de' });

		const { result } = renderHook(() => usePopupSettings());

		await act(async () => {
			await Promise.resolve();
		});

		expect(result.current.interfaceLanguage).toBe('de');

		await act(async () => {
			result.current.setInterfaceLanguage('fr');
			await Promise.resolve();
		});

		expect(result.current.interfaceLanguage).toBe('fr');

		const stored = await browser.storage.local.get(INTERFACE_LANGUAGE_STORAGE_KEY);

		expect(stored[INTERFACE_LANGUAGE_STORAGE_KEY]).toBe('fr');
	});

	it('keeps a user-changed interface language when its read resolves late', async () => {
		await browser.storage.local.set({ [INTERFACE_LANGUAGE_STORAGE_KEY]: 'de' });

		let releaseGet: () => void = () => {};
		const getGate = new Promise<void>((resolve) => {
			releaseGet = resolve;
		});
		const baseGet = browser.storage.local.get.bind(browser.storage.local);

		vi.spyOn(browser.storage.local, 'get').mockImplementation(async (keys) => {
			if (keys === INTERFACE_LANGUAGE_STORAGE_KEY) {
				await getGate;
			}

			return baseGet(keys as never);
		});

		const { result } = renderHook(() => usePopupSettings());

		act(() => {
			result.current.setInterfaceLanguage('fr');
		});

		await act(async () => {
			releaseGet();
		});

		expect(result.current.interfaceLanguage).toBe('fr');
	});
});
