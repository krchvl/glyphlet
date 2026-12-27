import { createContext } from 'react';

import { en } from './catalogs/en';
import type { MessageKey } from './catalogs/en';
import { createTranslator } from './create-translator';
import { DEFAULT_LOCALE } from './types';
import type { Translator } from './types';

// The default keeps every surface renderable without a provider: a component
// mounted in isolation (a test, a story) shows the source language instead of
// failing. Entrypoints always install a provider for the resolved locale.
const fallbackTranslator: Translator<MessageKey> = createTranslator({
	locale: DEFAULT_LOCALE,
	catalogs: { en },
	defaultCatalog: en,
});

// UI components receive the translator through this context so one resolved
// locale serves the whole surface.
export const I18nContext = createContext<Translator<MessageKey>>(fallbackTranslator);
