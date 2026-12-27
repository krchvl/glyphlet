import type { ReactNode } from 'react';

import type { MessageKey } from './catalogs/en';
import { I18nContext } from './context';
import type { Translator } from './types';

export function I18nProvider({
	translator,
	children,
}: {
	translator: Translator<MessageKey>;
	children: ReactNode;
}) {
	return <I18nContext.Provider value={translator}>{children}</I18nContext.Provider>;
}
