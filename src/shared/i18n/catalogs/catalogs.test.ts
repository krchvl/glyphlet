import { describe, expect, it } from 'vitest';

import { CATALOGS, en } from './index';
import type { MessageKey } from './en';
import { pluralCategoriesFor } from '../plural';
import { SUPPORTED_LOCALES } from '../types';
import type { Locale, Message, PluralForms } from '../types';

const KEYS = Object.keys(en) as MessageKey[];

function isPlural(message: Message): message is PluralForms {
	return typeof message !== 'string';
}

function placeholders(message: Message): string[] {
	const templates = isPlural(message) ? Object.values(message) : [message];

	return [
		...new Set(
			templates.flatMap((template) =>
				[...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!),
			),
		),
	].sort();
}

describe('locale catalogs', () => {
	it.each(SUPPORTED_LOCALES)('%s defines every message key', (locale: Locale) => {
		const catalog = CATALOGS[locale];

		expect(Object.keys(catalog).sort()).toEqual([...KEYS].sort());
	});

	it.each(SUPPORTED_LOCALES)(
		'%s provides every plural category its language uses',
		(locale: Locale) => {
			const categories = pluralCategoriesFor(locale);
			const catalog = CATALOGS[locale];

			for (const key of KEYS) {
				const message = catalog[key];

				if (!isPlural(message)) {
					continue;
				}

				// A missing category silently falls back to `other`, which reads as a
				// grammar error rather than as a translation gap; the type system cannot
				// catch it because the form set differs per language.
				const provided = Object.keys(message).sort();

				expect({ key, categories: provided }).toEqual({ key, categories });
				expect(categories.filter((category) => !(category in message))).toEqual([]);
			}
		},
	);

	it.each(SUPPORTED_LOCALES)(
		'%s keeps the placeholders of the source message',
		(locale: Locale) => {
			const catalog = CATALOGS[locale];
			const mismatched = KEYS.filter(
				(key) => placeholders(catalog[key]).join(',') !== placeholders(en[key]).join(','),
			).map((key) => ({
				key,
				expected: placeholders(en[key]),
				actual: placeholders(catalog[key]),
			}));

			expect(mismatched).toEqual([]);
		},
	);

	it.each(SUPPORTED_LOCALES.filter((locale) => locale !== 'en'))(
		'%s does not leave English copy in place',
		(locale: Locale) => {
			const catalog = CATALOGS[locale];
			// Placeholders, product names and byte units are language-neutral, so a
			// shared value is only suspicious when it is a full sentence.
			const untranslated = KEYS.filter((key) => {
				const source = en[key];
				const message = catalog[key];

				if (typeof source !== 'string' || typeof message !== 'string') {
					return false;
				}

				return source === message && source.split(' ').length > 3;
			});

			expect(untranslated).toEqual([]);
		},
	);
});
