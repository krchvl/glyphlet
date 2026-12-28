import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { pickerDe } from './de';
import { pickerEn } from './en';
import type { PickerMessageKey } from './en';
import { pickerEs } from './es';
import { pickerFr } from './fr';
import { pickerIt } from './it';
import { pickerRu } from './ru';
import { pickerZhCN } from './zh-CN';
import { pluralCategoriesFor } from '../plural';
import { SUPPORTED_LOCALES } from '../types';
import type { Locale, Message, PluralForms } from '../types';

const CATALOGS: Record<Locale, Record<PickerMessageKey, Message>> = {
	en: pickerEn,
	ru: pickerRu,
	de: pickerDe,
	es: pickerEs,
	fr: pickerFr,
	it: pickerIt,
	'zh-CN': pickerZhCN,
};

const KEYS = Object.keys(pickerEn) as PickerMessageKey[];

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

describe('picker catalogs', () => {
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

				expect({ key, categories: Object.keys(message).sort() }).toEqual({ key, categories });
			}
		},
	);

	it.each(SUPPORTED_LOCALES)(
		'%s keeps the placeholders of the source message',
		(locale: Locale) => {
			const catalog = CATALOGS[locale];
			const mismatched = KEYS.filter(
				(key) => placeholders(catalog[key]).join(',') !== placeholders(pickerEn[key]).join(','),
			).map((key) => ({
				key,
				expected: placeholders(pickerEn[key]),
				actual: placeholders(catalog[key]),
			}));

			expect(mismatched).toEqual([]);
		},
	);

	it('contains no key that the picker does not render', () => {
		const controller = readFileSync(
			join(process.cwd(), 'src/content/element-rules/picker/picker-controller.ts'),
			'utf8',
		);

		const unused = KEYS.filter(
			(key) => !controller.includes(`'${key}'`) && !controller.includes(`"${key}"`),
		);

		expect(unused).toEqual([]);
	});
});
