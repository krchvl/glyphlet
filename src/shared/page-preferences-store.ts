import {
	BANNER_PREFERENCES_STORAGE_KEYS,
	addNeverTranslateLanguage,
	parseBannerPreferences,
	normalizeLanguageKey,
	pruneSiteSnoozes,
	setSiteSnooze,
	snoozeExpiry,
} from '@/shared/banner-preferences';
import type { BannerPreferences, SiteBannerSnoozeDuration } from '@/shared/banner-preferences';
import {
	DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY,
	DEFAULT_TARGET_LANGUAGE_STORAGE_KEY,
	parseDefaultSourceLanguage,
	parseDefaultTargetLanguage,
} from '@/shared/settings';
import {
	SITE_AUTO_TRANSLATE_STORAGE_KEY,
	parseSiteAutoTranslateSites,
} from '@/shared/site-auto-translate';
import type {
	SiteAutoTranslatePreference,
	SiteAutoTranslateSites,
} from '@/shared/site-auto-translate';

type StorageArea = {
	get: (keys: string[]) => Promise<Record<string, unknown>>;
	set: (items: Record<string, unknown>) => Promise<void>;
};

const STORED_TARGET_LANGUAGE_KEY = 'translation:targetLanguage';

export type BannerPreferencesStore = {
	load: () => Promise<BannerPreferences>;
	readStoredTargetLanguage: () => Promise<string | null>;
	readStoredDefaultTargetLanguage: () => Promise<string | null>;
	readStoredDefaultSourceLanguage: () => Promise<string | null>;
	readSiteAutoTranslateSites: () => Promise<SiteAutoTranslateSites>;
	clearSuggestionExclusions: (origin: string, language: string) => Promise<void>;
	saveNeverTranslateLanguage: (language: string) => Promise<void>;
	saveSiteSnooze: (origin: string, duration: SiteBannerSnoozeDuration) => Promise<void>;
	saveSiteAutoTranslate: (origin: string, preference: SiteAutoTranslatePreference) => Promise<void>;
	disableSiteAutoTranslate: (origin: string) => Promise<void>;
};

function defaultStorageArea(): StorageArea {
	return browser.storage.local as unknown as StorageArea;
}

export function createBannerPreferencesStore(
	area: StorageArea = defaultStorageArea(),
): BannerPreferencesStore {
	let writeChain: Promise<unknown> = Promise.resolve();

	// The saves are read-modify-write cycles over shared keys: serializing them
	// inside one context keeps two concurrent saves (or a save racing a clear
	// in the same context) from writing against the same stale snapshot.
	// Writers in different contexts remain last-writer-wins per key, which
	// browser.storage.local cannot do better without a transactional API.
	const serializeWrite = <T>(operation: () => Promise<T>): Promise<T> => {
		const run = writeChain.then(operation, operation);
		writeChain = run.then(
			() => undefined,
			() => undefined,
		);

		return run;
	};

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

	const readStoredDefaultSourceLanguage = async (): Promise<string | null> => {
		const stored = await area.get([DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY]);

		return parseDefaultSourceLanguage(stored[DEFAULT_SOURCE_LANGUAGE_STORAGE_KEY]);
	};

	const readSiteAutoTranslateSites = async (): Promise<SiteAutoTranslateSites> => {
		const stored = await area.get([SITE_AUTO_TRANSLATE_STORAGE_KEY]);

		return parseSiteAutoTranslateSites(stored[SITE_AUTO_TRANSLATE_STORAGE_KEY]);
	};

	const writeSiteAutoTranslate = (
		origin: string,
		update: (sites: SiteAutoTranslateSites) => SiteAutoTranslateSites,
	): Promise<void> =>
		serializeWrite(async () => {
			const sites = await readSiteAutoTranslateSites();

			await area.set({ [SITE_AUTO_TRANSLATE_STORAGE_KEY]: update(sites) });
		});

	const clearSuggestionExclusions = (origin: string, language: string): Promise<void> =>
		serializeWrite(async () => {
			const current = await load();
			const siteSnoozes = { ...current.siteSnoozes };
			delete siteSnoozes[origin];

			await area.set({
				[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes]: siteSnoozes,
				[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages]:
					current.neverTranslateLanguages.filter((key) => key !== normalizeLanguageKey(language)),
			});
		});

	const saveNeverTranslateLanguage = (language: string): Promise<void> =>
		serializeWrite(async () => {
			const current = await load();
			const next = addNeverTranslateLanguage(current, language);

			await area.set({
				[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages]: next.neverTranslateLanguages,
			});
		});

	const saveSiteSnooze = (origin: string, duration: SiteBannerSnoozeDuration): Promise<void> =>
		serializeWrite(async () => {
			const current = pruneSiteSnoozes(await load(), Date.now());
			const next = setSiteSnooze(current, origin, snoozeExpiry(duration, Date.now()));

			await area.set({
				[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes]: next.siteSnoozes,
			});
		});

	const saveSiteAutoTranslate = (
		origin: string,
		preference: SiteAutoTranslatePreference,
	): Promise<void> =>
		writeSiteAutoTranslate(origin, (sites) => ({
			...sites,
			[origin]: {
				sourceLanguage: preference.sourceLanguage,
				targetLanguage: preference.targetLanguage,
			},
		}));

	const disableSiteAutoTranslate = (origin: string): Promise<void> =>
		writeSiteAutoTranslate(origin, (sites) => ({ ...sites, [origin]: null }));

	return {
		load,
		readStoredTargetLanguage,
		readStoredDefaultTargetLanguage,
		readStoredDefaultSourceLanguage,
		readSiteAutoTranslateSites,
		clearSuggestionExclusions,
		saveNeverTranslateLanguage,
		saveSiteSnooze,
		saveSiteAutoTranslate,
		disableSiteAutoTranslate,
	};
}
