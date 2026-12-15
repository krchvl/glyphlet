import { THEME_STORAGE_KEY, parseThemePreference, resolveThemePreference } from '@/shared/settings';
import type { ThemePreference } from '@/shared/settings';

type ThemeStorage = {
	get: (keys: string[]) => Promise<Record<string, unknown>>;
};

type StorageChangeRecord = Record<string, { newValue?: unknown }>;

type ThemeStorageEvents = {
	addListener: (listener: (changes: StorageChangeRecord, areaName: string) => void) => void;
	removeListener: (listener: (changes: StorageChangeRecord, areaName: string) => void) => void;
};

export type BannerThemeDeps = {
	wrapper: HTMLElement;
	storage?: ThemeStorage;
	storageEvents?: ThemeStorageEvents;
	prefersDark?: MediaQueryList | null;
};

export type BannerThemeController = {
	dispose: () => void;
};

function defaultStorage(): ThemeStorage {
	return browser.storage.local as unknown as ThemeStorage;
}

function defaultStorageEvents(): ThemeStorageEvents {
	return browser.storage.onChanged as unknown as ThemeStorageEvents;
}

function defaultPrefersDark(): MediaQueryList | null {
	return window.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
}

export function createBannerThemeController(deps: BannerThemeDeps): BannerThemeController {
	const wrapper = deps.wrapper;
	const storage = deps.storage ?? defaultStorage();
	const storageEvents = deps.storageEvents ?? defaultStorageEvents();
	const prefersDark = deps.prefersDark === undefined ? defaultPrefersDark() : deps.prefersDark;

	let disposed = false;
	let preference: ThemePreference = 'system';
	let preferenceRevision = 0;

	const apply = () => {
		wrapper.dataset.theme = resolveThemePreference(preference, prefersDark?.matches === true);
	};

	// The media-query result is available synchronously, so the system theme is
	// correct before the first paint; the stored preference refines it afterwards.
	apply();

	void storage
		.get([THEME_STORAGE_KEY])
		.then((stored) => {
			// A live change event that arrived while the initial read was in
			// flight is newer than the snapshot the read returns.
			if (disposed || preferenceRevision > 0) {
				return;
			}

			preference = parseThemePreference(stored[THEME_STORAGE_KEY]);
			apply();
		})
		.catch(() => undefined);

	const onStorageChanged = (changes: StorageChangeRecord, areaName: string): void => {
		if (areaName !== 'local' || changes[THEME_STORAGE_KEY] === undefined) {
			return;
		}

		preferenceRevision += 1;
		preference = parseThemePreference(changes[THEME_STORAGE_KEY]!.newValue);
		apply();
	};

	const onSchemeChange = (): void => {
		apply();
	};

	storageEvents.addListener(onStorageChanged);
	prefersDark?.addEventListener('change', onSchemeChange);

	return {
		dispose: () => {
			if (disposed) {
				return;
			}

			disposed = true;
			storageEvents.removeListener(onStorageChanged);
			prefersDark?.removeEventListener('change', onSchemeChange);
		},
	};
}
