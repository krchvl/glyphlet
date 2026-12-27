import { interpolate, isPluralForms, readPluralForm } from './interpolate';
import { selectPluralCategory } from './plural';
import type { Catalog, Locale, Message, TranslateParams, Translator } from './types';

export type CreateTranslatorOptions<Key extends string> = {
	locale: Locale;
	catalogs: Partial<Record<Locale, Catalog>>;
	defaultCatalog: Record<Key, Message>;
	onMissingKey?: (locale: Locale, key: string) => void;
};

// A translator is created per entrypoint from a fixed catalog set, so it does not
// reach for browser APIs itself: the caller resolves the locale once.
export function createTranslator<Key extends string>(
	options: CreateTranslatorOptions<Key>,
): Translator<Key> {
	const { locale, catalogs, defaultCatalog, onMissingKey } = options;

	function lookup(key: string): Message | undefined {
		const message = catalogs[locale]?.[key];

		if (message !== undefined) {
			return message;
		}

		onMissingKey?.(locale, key);

		return defaultCatalog[key as Key];
	}

	return {
		locale,
		t: (key, params) => {
			const message = lookup(key);

			// A missing key returns the key itself rather than an empty string: the
			// problem is then visible in the UI and in a test, not only in a log.
			if (message === undefined) {
				return key;
			}

			return render(message, locale, params);
		},
	};
}

function render(message: Message, locale: Locale, params: TranslateParams | undefined): string {
	if (!isPluralForms(message)) {
		return interpolate(message, params);
	}

	return interpolate(
		readPluralForm(message, selectPluralCategory(locale, readCount(params), categoriesOf(message))),
		params,
	);
}

function readCount(params: TranslateParams | undefined): number {
	const value = params?.count;

	if (typeof value === 'number') {
		return value;
	}

	const parsed = Number(value ?? 0);

	return Number.isFinite(parsed) ? parsed : 0;
}

function categoriesOf(forms: Record<string, string | undefined>): string[] {
	return Object.keys(forms).filter((category) => forms[category] !== undefined);
}
