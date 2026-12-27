import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const SOURCE_ROOT = join(process.cwd(), 'src');

// The popup catalog set is the largest piece of the localization layer: seven
// locales of the full message set. A context that never renders the popup must
// not pull it in — the background service worker pays for it in its startup
// bundle, and the injected content runtime would ship it to every visited page.
const NON_UI_CONTEXTS = ['content/', 'background/', 'engine/', 'entrypoints/content-runtime.ts'];

const POPUP_ONLY_MODULES = [
	'shared/i18n/catalogs',
	'shared/i18n/translator',
	'shared/i18n/react',
	'shared/i18n/provider',
	'shared/i18n/context',
];

function sourceFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);

		if (entry.isDirectory()) {
			return sourceFiles(path);
		}

		return /\.[jt]sx?$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : [];
	});
}

function isNonUiContext(relativePath: string): boolean {
	return NON_UI_CONTEXTS.some((prefix) =>
		prefix.endsWith('/')
			? relativePath.startsWith(prefix)
			: relativePath === prefix || relativePath.startsWith(prefix.replace(/\.[jt]sx?$/, '')),
	);
}

describe('localization boundaries', () => {
	it('keeps the popup catalog out of contexts that never render the popup', () => {
		const violations = sourceFiles(SOURCE_ROOT).flatMap((path) => {
			const relativePath = relative(SOURCE_ROOT, path).replaceAll('\\', '/');

			if (!isNonUiContext(relativePath)) {
				return [];
			}

			const source = readFileSync(path, 'utf8');
			const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]!);
			const offenders = POPUP_ONLY_MODULES.filter((module) =>
				imports.some((specifier) => specifier.includes(module)),
			);

			return offenders.length === 0 ? [] : [{ file: relativePath, offenders }];
		});

		expect(violations).toEqual([]);
	});
});
