import { useCallback, useContext } from 'react';

import type { MessageKey } from './catalogs/en';
import { I18nContext } from './context';
import type { LocalizedMessage } from './protocol-messages';
import type { Translator } from './types';

function useTranslator(): Translator<MessageKey> {
	return useContext(I18nContext);
}

export function useT(): Translator<MessageKey>['t'] {
	return useTranslator().t;
}

// `Intl.DisplayNames`, dates and numbers follow the interface language, so the
// locale travels with the translator rather than being resolved a second time.
export function useLocale(): Translator<MessageKey>['locale'] {
	return useTranslator().locale;
}

// A message that crossed the protocol is data until it reaches a surface; this
// is the single place that turns it into the user's language.
export function useMessage(): (message: LocalizedMessage | null) => string | null {
	const t = useT();

	return useCallback((message) => (message === null ? null : t(message.key, message.params)), [t]);
}
