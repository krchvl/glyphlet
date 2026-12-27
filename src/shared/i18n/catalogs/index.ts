import { de } from './de';
import { en } from './en';
import { es } from './es';
import { fr } from './fr';
import { it } from './it';
import { ru } from './ru';
import { zhCN } from './zh-CN';
import type { MessageKey } from './en';
import type { Locale, Message } from '../types';

export { de, en, es, fr, it, ru, zhCN };
export type { MessageKey };

export const CATALOGS: Record<Locale, Record<MessageKey, Message>> = {
	en,
	ru,
	de,
	es,
	fr,
	it,
	'zh-CN': zhCN,
};
