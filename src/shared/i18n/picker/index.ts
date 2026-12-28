import { createTranslator } from '../create-translator';
import type { Catalog, Locale, Translator } from '../types';
import { pickerDe } from './de';
import { pickerEn } from './en';
import type { PickerMessageKey } from './en';
import { pickerEs } from './es';
import { pickerFr } from './fr';
import { pickerIt } from './it';
import { pickerRu } from './ru';
import { pickerZhCN } from './zh-CN';

// Only the picker's own copy ships here: the injected content script must not
// carry the popup's full message set.
const CATALOGS: Record<Locale, Catalog> = {
	en: pickerEn,
	ru: pickerRu,
	de: pickerDe,
	es: pickerEs,
	fr: pickerFr,
	it: pickerIt,
	'zh-CN': pickerZhCN,
};

export type PickerTranslator = Translator<PickerMessageKey>;

export function createPickerTranslator(locale: Locale): PickerTranslator {
	return createTranslator({ locale, catalogs: CATALOGS, defaultCatalog: pickerEn });
}
