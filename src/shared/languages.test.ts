import { describe, expect, it } from 'vitest';

import { buildLanguageOptions, countCounterparts, getLanguageInfo } from './languages';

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
});

describe('getLanguageInfo', () => {
	it('returns the English name, the native name and the code', () => {
		expect(getLanguageInfo('ru')).toEqual({
			code: 'ru',
			name: 'Russian',
			nativeName: 'Русский',
			script: 'Cyrillic',
			rightToLeft: false,
		});
	});

	it('marks right-to-left languages', () => {
		expect(getLanguageInfo('ar').rightToLeft).toBe(true);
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
			rightToLeft: false,
		});
	});

	it('does not throw for structurally invalid tags', () => {
		expect(getLanguageInfo('en_US')).toEqual({
			code: 'en_US',
			name: 'en_US',
			nativeName: '',
			script: null,
			rightToLeft: false,
		});
	});

	it('counts distinct counterpart languages from pairs', () => {
		const pairs = [
			{ sourceLanguage: 'en', targetLanguage: 'es' },
			{ sourceLanguage: 'en', targetLanguage: 'ru' },
			{ sourceLanguage: 'ru', targetLanguage: 'en' },
			{ sourceLanguage: 'de', targetLanguage: 'en' },
		];

		expect(countCounterparts('en', pairs)).toBe(3);
		expect(countCounterparts('de', pairs)).toBe(1);
		expect(countCounterparts('fr', pairs)).toBe(0);
	});
});
