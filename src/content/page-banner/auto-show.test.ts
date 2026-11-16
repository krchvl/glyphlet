import { describe, expect, it } from 'vitest';

import type { BannerPreferences } from '@/shared/banner-preferences';

import { resolveAutoShowPair, resolveManualPair } from './auto-show';

const PAIRS = [
	{ sourceLanguage: 'en', targetLanguage: 'ru' },
	{ sourceLanguage: 'ru', targetLanguage: 'en' },
	{ sourceLanguage: 'zh-hans', targetLanguage: 'en' },
	{ sourceLanguage: 'zh-hant', targetLanguage: 'en' },
];

const NO_PREFERENCES: BannerPreferences = {
	neverTranslateLanguages: [],
	siteSnoozes: {},
};

describe('resolveAutoShowPair', () => {
	const base = {
		declaredLanguage: 'en',
		browserLanguage: 'ru',
		pairs: PAIRS,
		preferences: NO_PREFERENCES,
		origin: 'https://example.com',
		now: 1000,
	};

	it('suggests a direct pair when the languages differ', () => {
		expect(resolveAutoShowPair(base)).toEqual({
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			supported: true,
		});
	});

	it('stays silent when the page already matches the browser language', () => {
		expect(resolveAutoShowPair({ ...base, browserLanguage: 'en' })).toBeNull();
	});

	it('stays silent for unknown or ambiguous languages', () => {
		expect(resolveAutoShowPair({ ...base, declaredLanguage: null })).toBeNull();
		expect(resolveAutoShowPair({ ...base, declaredLanguage: 'zh' })).toBeNull();
		expect(resolveAutoShowPair({ ...base, declaredLanguage: 'de' })).toBeNull();
	});

	it('stays silent when the declared language has no supported pairs', () => {
		expect(
			resolveAutoShowPair({
				...base,
				declaredLanguage: 'ru',
				browserLanguage: 'en',
				pairs: [{ sourceLanguage: 'en', targetLanguage: 'ru' }],
			}),
		).toBeNull();
	});

	it('shows a supported fallback target when the browser language has no pair', () => {
		expect(
			resolveAutoShowPair({
				...base,
				declaredLanguage: 'zh-CN',
				browserLanguage: 'ru',
			}),
		).toEqual({
			sourceLanguage: 'zh-hans',
			targetLanguage: 'en',
			supported: true,
		});
	});

	it('prefers the browser language when the source has a pair for it', () => {
		expect(
			resolveAutoShowPair({
				...base,
				declaredLanguage: 'zh-CN',
				browserLanguage: 'en',
			}),
		).toEqual({
			sourceLanguage: 'zh-hans',
			targetLanguage: 'en',
			supported: true,
		});
	});

	it('stays silent when the resolved browser language matches the page language', () => {
		expect(
			resolveAutoShowPair({
				...base,
				declaredLanguage: 'zh-CN',
				browserLanguage: 'zh',
			}),
		).toBeNull();
	});

	it('respects never-translate languages and site snoozes', () => {
		expect(
			resolveAutoShowPair({
				...base,
				preferences: { neverTranslateLanguages: ['en'], siteSnoozes: {} },
			}),
		).toBeNull();
		expect(
			resolveAutoShowPair({
				...base,
				preferences: {
					neverTranslateLanguages: [],
					siteSnoozes: { 'https://example.com': 2000 },
				},
			}),
		).toBeNull();
		expect(
			resolveAutoShowPair({
				...base,
				preferences: {
					neverTranslateLanguages: [],
					siteSnoozes: { 'https://example.com': 500 },
				},
			}),
		).toEqual({ sourceLanguage: 'en', targetLanguage: 'ru', supported: true });
	});
});

describe('resolveManualPair', () => {
	it('prefers the browser language and falls back to the stored target', () => {
		expect(
			resolveManualPair({
				declaredLanguage: 'en',
				browserLanguage: 'en',
				storedTargetLanguage: 'ru',
				pairs: PAIRS,
			}),
		).toEqual({ sourceLanguage: 'en', targetLanguage: 'ru', supported: true });
	});

	it('uses the browser language when it differs from the page language', () => {
		expect(
			resolveManualPair({
				declaredLanguage: 'ru',
				browserLanguage: 'en',
				storedTargetLanguage: 'ru',
				pairs: PAIRS,
			}),
		).toEqual({ sourceLanguage: 'ru', targetLanguage: 'en', supported: true });
	});

	it('keeps an unsupported pair visible but marked unsupported', () => {
		expect(
			resolveManualPair({
				declaredLanguage: 'de',
				browserLanguage: 'de',
				storedTargetLanguage: null,
				pairs: [{ sourceLanguage: 'en', targetLanguage: 'ru' }],
			}),
		).toEqual({ sourceLanguage: 'de', targetLanguage: 'ru', supported: false });
	});

	it('returns null without catalog pairs', () => {
		expect(
			resolveManualPair({
				declaredLanguage: 'en',
				browserLanguage: 'ru',
				storedTargetLanguage: null,
				pairs: [],
			}),
		).toBeNull();
	});
});
