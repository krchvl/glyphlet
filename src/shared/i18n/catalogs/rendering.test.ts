import { describe, expect, it } from 'vitest';

import { CATALOGS, en } from './index';
import type { MessageKey } from './en';
import { createTranslator } from '../create-translator';
import { pluralCategoriesFor } from '../plural';
import { SUPPORTED_LOCALES } from '../types';
import type { Message, PluralForms, TranslateParams } from '../types';

const KEYS = Object.keys(en) as MessageKey[];

// Counts that reach every CLDR category the shipped languages use: 0 and 2–21
// cover `one`/`few`/`many` in Russian, 11 and 21 the teen and `one`-again forms,
// and a large count the compact `many` category of the Romance languages.
const COUNTS = [0, 1, 2, 3, 5, 11, 21, 100, 1_000_000];

// Russian reaches `other` only through a fractional count; no surface shows one,
// but the catalog carries the form because `Intl.PluralRules` reports it.
const REACHABILITY_COUNTS = [...COUNTS, 1.5];

function isPlural(message: Message): message is PluralForms {
	return typeof message !== 'string';
}

function placeholderNames(message: Message): string[] {
	const templates = isPlural(message) ? Object.values(message) : [message];

	return [
		...new Set(
			templates.flatMap((template) =>
				[...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!),
			),
		),
	];
}

describe('catalog rendering', () => {
	it.each(SUPPORTED_LOCALES)(
		'%s renders every message without a leftover placeholder',
		(locale) => {
			const translator = createTranslator({ locale, catalogs: CATALOGS, defaultCatalog: en });
			const failures: { key: MessageKey; rendered: string }[] = [];

			for (const key of KEYS) {
				const message = CATALOGS[locale][key];
				const counts = isPlural(message) ? COUNTS : [1];

				for (const count of counts) {
					const params: TranslateParams = Object.fromEntries(
						placeholderNames(message).map((name) => [name, count]),
					);
					const rendered = translator.t(key, params);

					if (rendered.trim() === '' || /\{\w+\}/.test(rendered)) {
						failures.push({ key, rendered });
					}
				}
			}

			expect(failures).toEqual([]);
		},
	);

	it.each(SUPPORTED_LOCALES)(
		'%s plural forms are all reachable with the sample counts',
		(locale) => {
			const rules = new Intl.PluralRules(locale);
			const reachable = new Set<string>(REACHABILITY_COUNTS.map((count) => rules.select(count)));
			const missing = pluralCategoriesFor(locale).filter((category) => !reachable.has(category));

			expect(missing).toEqual([]);
		},
	);
});
