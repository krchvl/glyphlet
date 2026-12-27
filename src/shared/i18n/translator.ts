import { createTranslator } from './create-translator';
import { CATALOGS, en } from './catalogs';
import type { MessageKey } from './catalogs';
import type { Locale, Translator } from './types';

export function createUiTranslator(locale: Locale): Translator<MessageKey> {
	return createTranslator({ locale, catalogs: CATALOGS, defaultCatalog: en });
}
