import { describe, expect, it } from 'vitest';

import {
	addNeverTranslateLanguage,
	isLanguageSuppressed,
	isSiteSuppressed,
	parseBannerPreferences,
	pruneSiteSnoozes,
	setSiteSnooze,
	snoozeExpiry,
} from './banner-preferences';

describe('parseBannerPreferences', () => {
	it('normalizes languages and drops invalid entries', () => {
		expect(
			parseBannerPreferences({
				neverTranslateLanguages: ['EN-us', 'ru', 42, 'en_US', 'EN-US'],
				siteSnoozes: {
					'https://example.com': 1000,
					'https://forever.example': null,
					'https://bad.example': -1,
					'https://wrong.example': 'soon',
				},
			}),
		).toEqual({
			neverTranslateLanguages: ['en-us', 'ru'],
			siteSnoozes: {
				'https://example.com': 1000,
				'https://forever.example': null,
			},
		});
	});

	it('returns empty preferences for malformed storage', () => {
		expect(
			parseBannerPreferences({
				neverTranslateLanguages: 'en',
				siteSnoozes: [],
			}),
		).toEqual({ neverTranslateLanguages: [], siteSnoozes: {} });
	});
});

describe('banner suppression', () => {
	it('matches never-translate languages canonically', () => {
		const preferences = addNeverTranslateLanguage(
			{ neverTranslateLanguages: [], siteSnoozes: {} },
			'EN-us',
		);

		expect(preferences.neverTranslateLanguages).toEqual(['en-us']);
		expect(isLanguageSuppressed(preferences, 'en-US')).toBe(true);
		expect(isLanguageSuppressed(preferences, 'de')).toBe(false);
	});

	it('handles timed and permanent site snoozes', () => {
		const now = 1_000;

		expect(
			isSiteSuppressed(
				{ neverTranslateLanguages: [], siteSnoozes: { site: now + 1 } },
				'site',
				now,
			),
		).toBe(true);
		expect(
			isSiteSuppressed({ neverTranslateLanguages: [], siteSnoozes: { site: now } }, 'site', now),
		).toBe(false);
		expect(
			isSiteSuppressed({ neverTranslateLanguages: [], siteSnoozes: { site: null } }, 'site', now),
		).toBe(true);
	});

	it('computes snooze expiry and prunes expired entries', () => {
		expect(snoozeExpiry('1h', 0)).toBe(3_600_000);
		expect(snoozeExpiry('forever', 0)).toBeNull();

		expect(
			pruneSiteSnoozes(
				{
					neverTranslateLanguages: [],
					siteSnoozes: { expired: 10, active: 20, forever: null },
				},
				15,
			).siteSnoozes,
		).toEqual({ active: 20, forever: null });
	});

	it('writes timed and permanent site entries', () => {
		const preferences = setSiteSnooze(
			{ neverTranslateLanguages: [], siteSnoozes: {} },
			'https://example.com',
			null,
		);

		expect(preferences.siteSnoozes).toEqual({ 'https://example.com': null });
	});
});
