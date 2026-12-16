import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
	BANNER_PREFERENCES_STORAGE_KEYS,
	addNeverTranslateLanguage,
	parseBannerPreferences,
} from '@/shared/banner-preferences';

import { createBannerPreferencesStore } from '@/shared/page-preferences-store';
import { SITE_AUTO_TRANSLATE_STORAGE_KEY } from '@/shared/site-auto-translate';

type StorageAreaStub = {
	get: (keys: string[]) => Promise<Record<string, unknown>>;
	set: (items: Record<string, unknown>) => Promise<void>;
};

function createStorageStub() {
	const data: Record<string, unknown> = {};
	const setCalls: Record<string, unknown>[] = [];

	const area: StorageAreaStub = {
		get: vi.fn(async (keys: string[]) => {
			const snapshot: Record<string, unknown> = {};

			for (const key of keys) {
				snapshot[key] = data[key];
			}

			return snapshot;
		}),
		set: vi.fn(async (items: Record<string, unknown>) => {
			setCalls.push({ ...items });
			Object.assign(data, items);
		}),
	};

	return { area, data, setCalls };
}

describe('createBannerPreferencesStore', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it('applies concurrent never-translate saves without losing a language', async () => {
		const { area, data } = createStorageStub();
		const store = createBannerPreferencesStore(area);

		let releaseFirstLoad: () => void = () => {};
		const loadGate = new Promise<void>((resolve) => {
			releaseFirstLoad = resolve;
		});
		const baseGet = area.get;
		area.get = vi.fn(async (keys: string[]) => {
			await loadGate;

			return baseGet(keys);
		});

		const first = store.saveNeverTranslateLanguage('ru');
		const second = store.saveNeverTranslateLanguage('en');

		await Promise.resolve();
		releaseFirstLoad();

		await Promise.all([first, second]);

		const parsed = parseBannerPreferences({
			neverTranslateLanguages: data[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages],
			siteSnoozes: data[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes],
		});

		expect(parsed.neverTranslateLanguages).toEqual(expect.arrayContaining(['ru', 'en']));
		expect(addNeverTranslateLanguage(parsed, 'ru').neverTranslateLanguages).toHaveLength(2);
	});

	it('stores site auto-translate pairs and explicit opt-outs', async () => {
		const { area, data } = createStorageStub();
		const store = createBannerPreferencesStore(area);

		await store.saveSiteAutoTranslate('https://example.com', {
			sourceLanguage: 'en',
			targetLanguage: 'ru',
		});
		await store.saveSiteAutoTranslate('https://news.example.com', {
			sourceLanguage: 'de',
			targetLanguage: 'ru',
		});
		await store.disableSiteAutoTranslate('https://news.example.com');

		expect(await store.readSiteAutoTranslateSites()).toEqual({
			'https://example.com': { sourceLanguage: 'en', targetLanguage: 'ru' },
			'https://news.example.com': null,
		});
		expect(data[SITE_AUTO_TRANSLATE_STORAGE_KEY]).toEqual({
			'https://example.com': { sourceLanguage: 'en', targetLanguage: 'ru' },
			'https://news.example.com': null,
		});
	});

	it('serializes a save issued after another save so both writes land', async () => {
		const { area, data, setCalls } = createStorageStub();
		const store = createBannerPreferencesStore(area);

		await store.saveNeverTranslateLanguage('ru');
		await store.saveSiteSnooze('https://example.com', '1h');

		expect(setCalls).toHaveLength(2);
		expect(setCalls[0]).toHaveProperty(BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages);
		expect(setCalls[1]).toHaveProperty(BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes);

		const parsed = parseBannerPreferences({
			neverTranslateLanguages: data[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages],
			siteSnoozes: data[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes],
		});

		expect(parsed.neverTranslateLanguages).toEqual(['ru']);
	});
});
