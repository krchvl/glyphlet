import { describe, expect, it } from 'vitest';

import {
	buildLanguageOptions,
	capitalizeLanguageName,
	getLanguageInfo,
	resolveSupportedLanguageTag,
} from './languages';

describe('buildLanguageOptions', () => {
	it('maps codes to sorted English display names', () => {
		const options = buildLanguageOptions(['ru', 'en']);

		expect(options).toEqual([
			{ value: 'en', label: 'English' },
			{ value: 'ru', label: 'Russian' },
		]);
	});

	it('falls back to the code when no display name exists', () => {
		const options = buildLanguageOptions(['zzz']);

		expect(options).toEqual([{ value: 'zzz', label: 'zzz' }]);
	});

	it('expands language subtags into readable names', () => {
		const options = buildLanguageOptions(['zh-hans']);

		expect(options).toEqual([{ value: 'zh-hans', label: 'Simplified Chinese' }]);
	});

	it('labels the auto source instead of passing it to Intl', () => {
		const options = buildLanguageOptions(['auto']);

		expect(options).toEqual([{ value: 'auto', label: 'Auto-detect' }]);
	});

	it('falls back to the code for structurally invalid tags', () => {
		const options = buildLanguageOptions(['en_US']);

		expect(options).toEqual([{ value: 'en_US', label: 'en_US' }]);
	});

	it('capitalizes names in the interface language, not in the data', () => {
		const options = buildLanguageOptions(['ru', 'de', 'es'], 'ru');

		expect(options).toEqual([
			{ value: 'es', label: 'Испанский' },
			{ value: 'de', label: 'Немецкий' },
			{ value: 'ru', label: 'Русский' },
		]);
	});
});

describe('capitalizeLanguageName', () => {
	it('uppercases the first letter and leaves the rest alone', () => {
		expect(capitalizeLanguageName('русский')).toBe('Русский');
		expect(capitalizeLanguageName('français')).toBe('Français');
		expect(capitalizeLanguageName('中文（中国）')).toBe('中文（中国）');
	});

	it('returns an empty name unchanged', () => {
		expect(capitalizeLanguageName('')).toBe('');
	});
});

describe('resolveSupportedLanguageTag', () => {
	it('matches the canonical tag exactly', () => {
		expect(resolveSupportedLanguageTag('EN-us', ['en-us', 'en-gb'])).toBe('en-us');
	});

	it('uses the region to infer the script', () => {
		const supported = ['zh-hans', 'zh-hant'];

		expect(resolveSupportedLanguageTag('zh-CN', supported)).toBe('zh-hans');
		expect(resolveSupportedLanguageTag('zh-TW', supported)).toBe('zh-hant');
		expect(resolveSupportedLanguageTag('zh-Hans', supported)).toBe('zh-hans');
		expect(resolveSupportedLanguageTag('zh-Hant', supported)).toBe('zh-hant');
	});

	it('keeps a bare ambiguous language unresolved when several scripts exist', () => {
		expect(resolveSupportedLanguageTag('zh', ['zh-hans', 'zh-hant'])).toBeNull();
		expect(resolveSupportedLanguageTag('sr', ['sr-latn', 'sr-cyrl'])).toBeNull();
	});

	it('resolves a single script variant', () => {
		expect(resolveSupportedLanguageTag('sr-Latn', ['sr-latn'])).toBe('sr-latn');
		expect(resolveSupportedLanguageTag('sr-Cyrl', ['sr-cyrl'])).toBe('sr-cyrl');
	});

	it('accepts a region-neutral catalog language', () => {
		expect(resolveSupportedLanguageTag('pt-BR', ['pt'])).toBe('pt');
		expect(resolveSupportedLanguageTag('en-US', ['en'])).toBe('en');
	});

	it('refuses to swap conflicting regions', () => {
		expect(resolveSupportedLanguageTag('pt-PT', ['pt-br'])).toBeNull();
		expect(resolveSupportedLanguageTag('pt-BR', ['pt-pt'])).toBeNull();
		expect(resolveSupportedLanguageTag('pt', ['pt-br', 'pt-pt'])).toBeNull();
	});

	it('returns null for unsupported or invalid languages', () => {
		expect(resolveSupportedLanguageTag('de', ['en', 'es'])).toBeNull();
		expect(resolveSupportedLanguageTag('en_US', ['en'])).toBeNull();
	});
});

describe('getLanguageInfo', () => {
	it('returns the English name, the native name and the code', () => {
		expect(getLanguageInfo('ru')).toEqual({
			code: 'ru',
			name: 'Russian',
			nativeName: 'русский',
			script: 'Cyrillic',
		});
	});

	it('reports the script of a language', () => {
		expect(getLanguageInfo('ar').script).toBe('Arabic');
	});

	it('keeps the native name when it matches the English name', () => {
		const info = getLanguageInfo('en');

		expect(info.name).toBe('English');
		expect(info.nativeName).toBe('English');
	});

	it('describes the auto source without calling Intl with it', () => {
		expect(getLanguageInfo('auto')).toEqual({
			code: 'auto',
			name: 'Auto-detect',
			nativeName: '',
			script: null,
		});
	});

	it('keeps sentence-position names lowercase', () => {
		expect(getLanguageInfo('es', 'ru').name).toBe('испанский');
	});

	it('capitalizes only the name a list shows, never the one inside a sentence', () => {
		const listLabel = buildLanguageOptions(['es'], 'ru')[0]?.label;
		const sentenceName = getLanguageInfo('es', 'ru').name;

		expect(listLabel).toBe('Испанский');
		expect(sentenceName).toBe('испанский');
	});

	it('does not throw for structurally invalid tags', () => {
		expect(getLanguageInfo('en_US')).toEqual({
			code: 'en_US',
			name: 'en_US',
			nativeName: '',
			script: null,
		});
	});
});
