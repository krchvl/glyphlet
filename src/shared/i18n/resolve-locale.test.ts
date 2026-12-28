import { describe, expect, it } from 'vitest';

import { resolveInterfaceLocale, resolveLocale, toLocaleDirectoryName } from './resolve-locale';

describe('resolveLocale', () => {
	it('matches a supported language exactly', () => {
		expect(resolveLocale('en')).toBe('en');
		expect(resolveLocale('ru')).toBe('ru');
		expect(resolveLocale('de')).toBe('de');
	});

	it('matches a regional variant of a plain-language locale', () => {
		expect(resolveLocale('de-AT')).toBe('de');
		expect(resolveLocale('fr-CA')).toBe('fr');
		expect(resolveLocale('ru-RU')).toBe('ru');
	});

	it('matches the exact region for a region-specific locale', () => {
		expect(resolveLocale('zh-CN')).toBe('zh-CN');
		expect(resolveLocale('zh-Hans')).toBe('zh-CN');
	});

	it('does not treat Traditional Chinese as Simplified', () => {
		expect(resolveLocale('zh-TW')).toBe('en');
		expect(resolveLocale('zh-Hant')).toBe('en');
		expect(resolveLocale('zh-HK')).toBe('en');
	});

	it('falls back to the default locale for unsupported languages', () => {
		expect(resolveLocale('ja')).toBe('en');
		expect(resolveLocale('pt-BR')).toBe('en');
		expect(resolveLocale('')).toBe('en');
		expect(resolveLocale(null)).toBe('en');
		expect(resolveLocale(undefined)).toBe('en');
	});

	it('ignores casing and malformed tags', () => {
		expect(resolveLocale('RU')).toBe('ru');
		expect(resolveLocale('de-at')).toBe('de');
		expect(resolveLocale('not a tag')).toBe('en');
	});

	it('accepts the underscore form used by _locales directories', () => {
		expect(resolveLocale('zh_CN')).toBe('zh-CN');
	});
});

describe('resolveInterfaceLocale', () => {
	it('uses the browser language while the system option is selected', () => {
		expect(resolveInterfaceLocale('system', 'de-AT')).toBe('de');
		expect(resolveInterfaceLocale('system', 'zh-CN')).toBe('zh-CN');
		expect(resolveInterfaceLocale('system', 'ja')).toBe('en');
	});

	it('keeps an explicit preference regardless of the browser language', () => {
		expect(resolveInterfaceLocale('fr', 'de-AT')).toBe('fr');
		expect(resolveInterfaceLocale('zh-CN', 'en-US')).toBe('zh-CN');
	});
});

describe('toLocaleDirectoryName', () => {
	it('maps a BCP-47 tag to the underscore form Chrome expects', () => {
		expect(toLocaleDirectoryName('zh-CN')).toBe('zh_CN');
		expect(toLocaleDirectoryName('de')).toBe('de');
	});
});
