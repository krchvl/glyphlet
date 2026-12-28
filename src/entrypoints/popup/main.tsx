import '@fontsource-variable/inter';

import React from 'react';
import ReactDOM from 'react-dom/client';

import '@/shared/styles/tokens.css';
import '@/shared/styles/base.css';

import { resolveUiLocale } from '@/shared/i18n/browser-locale';

import App from './App';
import { applyTheme, readStoredTheme } from './lib/settings';

const locale = resolveUiLocale();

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
		<App />
	</React.StrictMode>,
);
