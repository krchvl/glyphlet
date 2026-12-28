import { describe, expect, it } from 'vitest';

import { parseInterfaceLanguagePreference } from './settings';

describe('parseInterfaceLanguagePreference', () => {
	it('accepts the system option and every supported locale', () => {
		expect(parseInterfaceLanguagePreference('system')).toBe('system');
		expect(parseInterfaceLanguagePreference('en')).toBe('en');
		expect(parseInterfaceLanguagePreference('ru')).toBe('ru');
		expect(parseInterfaceLanguagePreference('zh-CN')).toBe('zh-CN');
	});

	it('falls back to the system option for unknown or malformed values', () => {
		expect(parseInterfaceLanguagePreference('zh_CN')).toBe('system');
		expect(parseInterfaceLanguagePreference('ja')).toBe('system');
		expect(parseInterfaceLanguagePreference('')).toBe('system');
		expect(parseInterfaceLanguagePreference(null)).toBe('system');
		expect(parseInterfaceLanguagePreference(42)).toBe('system');
	});
});
