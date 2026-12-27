import { describe, expect, it, vi } from 'vitest';

import { createTranslator } from './create-translator';
import type { Message } from './types';

const en = {
	'menu.settings.title': 'Settings',
	'page.translating': 'Translating page…',
	'elements.count': {
		one: '{count} element',
		few: '{count} few',
		many: '{count} many',
		other: '{count} elements',
	},
	'model.downloaded': 'Downloaded {date}',
} satisfies Record<string, Message>;

const ru: typeof en = {
	'menu.settings.title': 'Настройки',
	'page.translating': 'Перевод страницы…',
	'elements.count': {
		one: '{count} элемент',
		few: '{count} элемента',
		many: '{count} элементов',
		other: '{count} элемента',
	},
	'model.downloaded': 'Загружено {date}',
};

function translatorFor(locale: 'en' | 'ru', catalogs = { en, ru }) {
	return createTranslator({ locale, catalogs, defaultCatalog: en });
}

describe('createTranslator', () => {
	it('renders the message of the requested locale', () => {
		expect(translatorFor('ru').t('menu.settings.title')).toBe('Настройки');
		expect(translatorFor('en').t('menu.settings.title')).toBe('Settings');
	});

	it('interpolates named placeholders', () => {
		const t = translatorFor('en').t;

		expect(t('model.downloaded', { date: 'Mar 3, 2026' })).toBe('Downloaded Mar 3, 2026');
	});

	it('keeps an unresolved placeholder visible instead of dropping it', () => {
		expect(translatorFor('en').t('model.downloaded')).toBe('Downloaded {date}');
	});

	it('selects the plural form of the locale', () => {
		const en2 = translatorFor('en').t;
		const ru2 = translatorFor('ru').t;

		expect(en2('elements.count', { count: 1 })).toBe('1 element');
		expect(en2('elements.count', { count: 5 })).toBe('5 elements');

		expect(ru2('elements.count', { count: 1 })).toBe('1 элемент');
		expect(ru2('elements.count', { count: 3 })).toBe('3 элемента');
		expect(ru2('elements.count', { count: 11 })).toBe('11 элементов');
	});

	it('falls back to the default catalog when a locale lacks the key', () => {
		const partial = { en, ru: { ...ru, 'menu.settings.title': undefined } } as never;
		const onMissingKey = vi.fn();

		const translator = createTranslator({
			locale: 'ru',
			catalogs: partial,
			defaultCatalog: en,
			onMissingKey,
		});

		expect(translator.t('menu.settings.title')).toBe('Settings');
		expect(onMissingKey).toHaveBeenCalledWith('ru', 'menu.settings.title');
	});

	it('returns the key itself when no catalog has it', () => {
		expect(translatorFor('en').t('unknown.key' as never)).toBe('unknown.key');
	});

	it('accepts a numeric string as the plural count', () => {
		expect(translatorFor('ru').t('elements.count', { count: '3' })).toBe('3 элемента');
	});
});
