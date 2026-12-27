import '@fontsource-variable/inter';

import React from 'react';
import ReactDOM from 'react-dom/client';

import '@/shared/styles/tokens.css';
import '@/shared/styles/base.css';

import { I18nProvider } from '@/shared/i18n/provider';
import { resolveUiLocale } from '@/shared/i18n/browser-locale';
import { createUiTranslator } from '@/shared/i18n/translator';

import App from './App';
import { applyTheme, readStoredTheme } from './lib/settings';

const locale = resolveUiLocale();
const translator = createUiTranslator(locale);

// `lang` drives hyphenation, quotation marks and CJK glyph selection; the
// static `en` in the document is only a fallback for the first paint.
document.documentElement.lang = locale;

// The stored theme is applied before the first paint reaches the screen; the
// splash covers the remaining storage latency so the popup never flashes the
// wrong theme.
void readStoredTheme()
	.then(applyTheme)
	.catch(() => undefined);

ReactDOM.createRoot(document.getElementById('root')!).render(
	<React.StrictMode>
		<I18nProvider translator={translator}>
			<App />
		</I18nProvider>
	</React.StrictMode>,
);
