import { describe, expect, it } from 'vitest';

import { buildLanguageOptions } from './languages';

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
