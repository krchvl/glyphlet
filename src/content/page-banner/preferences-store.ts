import {
	BANNER_PREFERENCES_STORAGE_KEYS,
	addNeverTranslateLanguage,
	parseBannerPreferences,
	pruneSiteSnoozes,
	setSiteSnooze,
	snoozeExpiry,
} from '@/shared/banner-preferences';
import type { BannerPreferences, SiteBannerSnoozeDuration } from '@/shared/banner-preferences';
import { DEFAULT_TARGET_LANGUAGE_STORAGE_KEY, parseDefaultTargetLanguage } from '@/shared/settings';

type StorageArea = {
	get: (keys: string[]) => Promise<Record<string, unknown>>;
	set: (items: Record<string, unknown>) => Promise<void>;
};

const STORED_TARGET_LANGUAGE_KEY = 'translation:targetLanguage';

export type BannerPreferencesStore = {
	load: () => Promise<BannerPreferences>;
	readStoredTargetLanguage: () => Promise<string | null>;
	readStoredDefaultTargetLanguage: () => Promise<string | null>;
	saveNeverTranslateLanguage: (language: string) => Promise<void>;
	saveSiteSnooze: (origin: string, duration: SiteBannerSnoozeDuration) => Promise<void>;
};

function defaultStorageArea(): StorageArea {
	return browser.storage.local as unknown as StorageArea;
}

export function createBannerPreferencesStore(
	area: StorageArea = defaultStorageArea(),
): BannerPreferencesStore {
	const load = async (): Promise<BannerPreferences> => {
		const stored = await area.get([
			BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages,
			BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes,
		]);

		return parseBannerPreferences({
			neverTranslateLanguages: stored[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages],
			siteSnoozes: stored[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes],
		});
	};

	const readStoredTargetLanguage = async (): Promise<string | null> => {
		const stored = await area.get([STORED_TARGET_LANGUAGE_KEY]);
		const value = stored[STORED_TARGET_LANGUAGE_KEY];

		return typeof value === 'string' && value !== '' ? value : null;
	};

	const readStoredDefaultTargetLanguage = async (): Promise<string | null> => {
		const stored = await area.get([DEFAULT_TARGET_LANGUAGE_STORAGE_KEY]);

		return parseDefaultTargetLanguage(stored[DEFAULT_TARGET_LANGUAGE_STORAGE_KEY]);
	};

	const saveNeverTranslateLanguage = async (language: string): Promise<void> => {
		const current = await load();
		const next = addNeverTranslateLanguage(current, language);

		await area.set({
			[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages]: next.neverTranslateLanguages,
		});
	};

	const saveSiteSnooze = async (
		origin: string,
		duration: SiteBannerSnoozeDuration,
	): Promise<void> => {
		const current = pruneSiteSnoozes(await load(), Date.now());
		const next = setSiteSnooze(current, origin, snoozeExpiry(duration, Date.now()));

		await area.set({
			[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes]: next.siteSnoozes,
		});
	};

	return {
		load,
		readStoredTargetLanguage,
		readStoredDefaultTargetLanguage,
		saveNeverTranslateLanguage,
		saveSiteSnooze,
	};
}
