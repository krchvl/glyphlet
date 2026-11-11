import { describe, expect, it } from 'vitest';

import { buildLanguageOptions, getLanguageInfo } from './languages';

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
});

describe('getLanguageInfo', () => {
	it('returns the English name, the native name and the code', () => {
		expect(getLanguageInfo('ru')).toEqual({
			code: 'ru',
			name: 'Russian',
			nativeName: 'Русский',
		});
	});

	it('keeps the native name when it matches the English name', () => {
		const info = getLanguageInfo('en');

		expect(info.name).toBe('English');
		expect(info.nativeName).toBe('English');
	});
});
