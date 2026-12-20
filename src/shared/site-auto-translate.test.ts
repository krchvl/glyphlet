import { describe, expect, it } from 'vitest';
import {
	parseSiteAutoTranslateSites,
	resolveSiteAutoTranslatePair,
} from '@/shared/site-auto-translate';

const pairs = [
	{ sourceLanguage: 'en', targetLanguage: 'es' },
	{ sourceLanguage: 'en', targetLanguage: 'ru' },
	{ sourceLanguage: 'de', targetLanguage: 'ru' },
];

describe('parseSiteAutoTranslateSites', () => {
	it('keeps valid pairs and explicit opt-outs', () => {
		expect(
			parseSiteAutoTranslateSites({
				'https://example.com': { sourceLanguage: 'en', targetLanguage: 'ru' },
				'https://news.example.com': null,
			}),
		).toEqual({
			'https://example.com': { sourceLanguage: 'en', targetLanguage: 'ru' },
			'https://news.example.com': null,
		});
	});

	it('drops malformed entries instead of trusting stored data', () => {
		expect(
			parseSiteAutoTranslateSites({
				'https://empty.example': { sourceLanguage: '', targetLanguage: 'ru' },
				'https://number.example': { sourceLanguage: 1, targetLanguage: 'ru' },
				'https://record.example': {},
				'': { sourceLanguage: 'en', targetLanguage: 'ru' },
				__proto__: { sourceLanguage: 'en', targetLanguage: 'ru' },
			}),
		).toEqual({});
		expect(parseSiteAutoTranslateSites(null)).toEqual({});
		expect(parseSiteAutoTranslateSites([{ sourceLanguage: 'en', targetLanguage: 'ru' }])).toEqual(
			{},
		);
	});
});

describe('resolveSiteAutoTranslatePair', () => {
	it('returns the remembered pair when the page declares its source language', () => {
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: 'en-US',
				pairs,
				preference: { sourceLanguage: 'en', targetLanguage: 'ru' },
			}),
		).toEqual({ sourceLanguage: 'en', targetLanguage: 'ru' });
	});

	it('refuses a page that declares another language', () => {
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: 'de',
				pairs,
				preference: { sourceLanguage: 'en', targetLanguage: 'ru' },
			}),
		).toBeNull();
	});

	it('refuses a missing or ambiguous declared language', () => {
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: null,
				pairs,
				preference: { sourceLanguage: 'en', targetLanguage: 'ru' },
			}),
		).toBeNull();
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: 'zh',
				pairs: [
					{ sourceLanguage: 'zh-Hans', targetLanguage: 'en' },
					{ sourceLanguage: 'zh-Hant', targetLanguage: 'en' },
				],
				preference: { sourceLanguage: 'zh-Hans', targetLanguage: 'en' },
			}),
		).toBeNull();
	});

	it('uses the default source for a page that declares nothing', () => {
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: null,
				pairs,
				preference: { sourceLanguage: 'en', targetLanguage: 'ru' },
				defaultSourceLanguage: 'en',
			}),
		).toEqual({ sourceLanguage: 'en', targetLanguage: 'ru' });
	});

	it('uses the default source for a page that declares an unsupported language', () => {
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: 'ja',
				pairs,
				preference: { sourceLanguage: 'de', targetLanguage: 'ru' },
				defaultSourceLanguage: 'de-DE',
			}),
		).toEqual({ sourceLanguage: 'de', targetLanguage: 'ru' });
	});

	it('refuses a default source that differs from the remembered one', () => {
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: null,
				pairs,
				preference: { sourceLanguage: 'en', targetLanguage: 'ru' },
				defaultSourceLanguage: 'de',
			}),
		).toBeNull();
	});

	it('refuses a target that is no longer available for the source', () => {
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: 'en',
				pairs,
				preference: { sourceLanguage: 'en', targetLanguage: 'fr' },
			}),
		).toBeNull();
		expect(
			resolveSiteAutoTranslatePair({
				declaredLanguage: 'en',
				pairs: [{ sourceLanguage: 'en', targetLanguage: 'en' }],
				preference: { sourceLanguage: 'en', targetLanguage: 'en' },
			}),
		).toBeNull();
	});
});
