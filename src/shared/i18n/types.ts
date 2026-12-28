// The catalog format is deliberately plain data: it must stay serializable, free
// of browser APIs, and readable to translators who do not read TypeScript. A
// message is either a single string or a set of plural categories keyed the way
// `Intl.PluralRules` names them.
export type PluralForms = {
	other: string;
	zero?: string;
	one?: string;
	two?: string;
	few?: string;
	many?: string;
};

export type Message = string | PluralForms;

export type TranslateParams = Record<string, string | number>;

// The internal locale code is a BCP-47 tag. Chrome's `_locales` directory uses
// underscores instead (`zh_CN`), which is a packaging concern only.
export const SUPPORTED_LOCALES = ['en', 'ru', 'de', 'es', 'fr', 'it', 'zh-CN'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

export const SYSTEM_INTERFACE_LANGUAGE = 'system' as const;

export type InterfaceLanguagePreference = typeof SYSTEM_INTERFACE_LANGUAGE | Locale;

// `Key` is the union of the default catalog's message names. Narrowing it is what
// turns a typo in `t('…')` into a compile error instead of a runtime fallback.
export interface Translator<Key extends string = string> {
	locale: Locale;
	t: (key: Key, params?: TranslateParams) => string;
}

export type Catalog = Record<string, Message>;
