import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { en } from './index';
import type { MessageKey } from './en';

// The catalog is not a dictionary of plausible strings: a key that no surface
// renders is dead weight for every translator and every locale. Rendering
// surfaces are the application modules; the catalog and the protocol key list
// declare keys rather than use them, so they are excluded from the scan.
const SOURCE_ROOT = join(process.cwd(), 'src');
const DECLARATIONS = ['shared/i18n/catalogs/', 'shared/i18n/picker/'];

function sourceFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);

		if (entry.isDirectory()) {
			return sourceFiles(path);
		}

		return /\.[jt]sx?$/.test(entry.name) &&
			!entry.name.endsWith('.test.ts') &&
			!entry.name.endsWith('.test.tsx')
			? [path]
			: [];
	});
}

describe('English catalog', () => {
	it('contains no key that no surface renders', () => {
		const sources = sourceFiles(SOURCE_ROOT)
			.filter((path) => {
				const relativePath = relative(SOURCE_ROOT, path).replaceAll('\\', '/');

				return !DECLARATIONS.some((directory) => relativePath.startsWith(directory));
			})
			.map((path) => readFileSync(path, 'utf8'))
			.join('\n');

		const unused = (Object.keys(en) as MessageKey[]).filter(
			(key) => !sources.includes(`'${key}'`) && !sources.includes(`"${key}"`),
		);

		expect(unused).toEqual([]);
	});
});
