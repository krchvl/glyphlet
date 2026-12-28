import { afterEach, describe, expect, it, vi } from 'vitest';

import { resolveUiLocale } from './browser-locale';

describe('resolveUiLocale', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('resolves the browser language while the system option is selected', () => {
		vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('de-AT');

		expect(resolveUiLocale()).toBe('de');
		expect(resolveUiLocale('system')).toBe('de');
	});

	it('returns an explicit preference without asking the browser', () => {
		const getUILanguage = vi.spyOn(browser.i18n, 'getUILanguage');

		expect(resolveUiLocale('fr')).toBe('fr');
		expect(getUILanguage).not.toHaveBeenCalled();
	});

	it('falls back to English when the browser language is unavailable', () => {
		vi.spyOn(browser.i18n, 'getUILanguage').mockImplementation(() => {
			throw new Error('unavailable');
		});

		expect(resolveUiLocale('system')).toBe('en');
	});
});
