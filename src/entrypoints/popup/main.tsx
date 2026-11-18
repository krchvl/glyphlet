import '@fontsource-variable/inter';

import React from 'react';
import ReactDOM from 'react-dom/client';

import '@/shared/styles/tokens.css';
import '@/shared/styles/base.css';

import App from './App';
import { applyTheme, readStoredTheme } from './lib/settings';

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
