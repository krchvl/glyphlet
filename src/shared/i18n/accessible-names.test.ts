import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const SOURCE_ROOT = join(process.cwd(), 'src');

// Props whose value reaches the user as text or as an accessible name.
// `aria-labelledby` and `htmlFor` are id references, not copy, and `alt=""`
// marks a decorative image, so those are not checked.
const TEXT_PROPS = ['aria-label', 'ariaLabel', 'label', 'placeholder', 'title', 'alt'];

const LITERAL_PROP = new RegExp(`\\b(?:${TEXT_PROPS.join('|')})=("([^"]*)"|'([^']*)')`, 'g');

function sourceFiles(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
		const path = join(directory, entry.name);

		if (entry.isDirectory()) {
			return sourceFiles(path);
		}

		return entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [path] : [];
	});
}

// `react/jsx-no-literals` checks JSX text and skips props, so a literal
// accessible name would otherwise pass lint while shipping untranslated.
describe('localized accessible names', () => {
	it('passes no string literal through a text or name prop', () => {
		const offenders = sourceFiles(SOURCE_ROOT).flatMap((path) => {
			const source = readFileSync(path, 'utf8');

			return [...source.matchAll(LITERAL_PROP)]
				.filter((match) => {
					const value = match[2] ?? match[3] ?? '';

					return value !== '';
				})
				.map((match) => ({
					file: relative(SOURCE_ROOT, path).replaceAll('\\', '/'),
					prop: match[0],
				}));
		});

		expect(offenders).toEqual([]);
	});
});
