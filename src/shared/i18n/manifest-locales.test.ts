import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { toLocaleDirectoryName } from './resolve-locale';
import { SUPPORTED_LOCALES } from './types';

// The browser reads the extension name and description from `_locales`, not from
// the application catalogs (i18n.md §7). A locale without that directory would
// fall back to the default-locale manifest strings while its popup is localized.
const LOCALES_ROOT = join(process.cwd(), 'public/_locales');

describe('manifest locales', () => {
	it('ships a messages file for every supported locale', () => {
		const directories = readdirSync(LOCALES_ROOT).sort();
		const expected = SUPPORTED_LOCALES.map(toLocaleDirectoryName).sort();

		expect(directories).toEqual(expected);
	});

	it.each(SUPPORTED_LOCALES)('%s defines the extension name and description', (locale) => {
		const messages = JSON.parse(
			readFileSync(join(LOCALES_ROOT, toLocaleDirectoryName(locale), 'messages.json'), 'utf8'),
		) as Record<string, { message?: unknown }>;

		expect(typeof messages.extName?.message).toBe('string');
		expect(typeof messages.extDescription?.message).toBe('string');
		expect((messages.extName!.message as string).trim()).not.toBe('');
		expect((messages.extDescription!.message as string).trim()).not.toBe('');
	});
});
