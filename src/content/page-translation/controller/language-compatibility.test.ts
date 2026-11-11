import { describe, expect, it } from 'vitest';

import { isLanguageCompatible } from './language-compatibility';

describe('isLanguageCompatible', () => {
	it('matches equal primary subtags case-insensitively', () => {
		expect(isLanguageCompatible('en', 'en')).toBe(true);
		expect(isLanguageCompatible('EN', 'en')).toBe(true);
	});

	it('accepts a regional variant of the requested source language', () => {
		expect(isLanguageCompatible('en-US', 'en')).toBe(true);
		expect(isLanguageCompatible('en', 'en-US')).toBe(true);
		expect(isLanguageCompatible('pt-BR', 'pt')).toBe(true);
	});

	it('rejects different primary subtags', () => {
		expect(isLanguageCompatible('de', 'en')).toBe(false);
		expect(isLanguageCompatible('de-AT', 'fr')).toBe(false);
	});

	it('treats invalid or unknown tags as unknown instead of conflicting', () => {
		expect(isLanguageCompatible('', 'en')).toBe(true);
		expect(isLanguageCompatible('   ', 'en')).toBe(true);
		expect(isLanguageCompatible('123', 'en')).toBe(true);
		expect(isLanguageCompatible('en', '123')).toBe(true);
		expect(isLanguageCompatible('x-custom', 'en')).toBe(true);
		expect(isLanguageCompatible('de-@@@', 'en')).toBe(true);
		expect(isLanguageCompatible('de-@@@', 'de')).toBe(true);
	});

	it('does not detect languages: only subtag equality decides', () => {
		expect(isLanguageCompatible('zh', 'zh-CN')).toBe(true);
		expect(isLanguageCompatible('zh-TW', 'zh-CN')).toBe(true);
	});
});
