import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'wxt';

const repoRoot = dirname(fileURLToPath(import.meta.url));

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
	srcDir: 'src',
	modules: ['@wxt-dev/module-react'],

	manifest: ({ browser }) => ({
		// The store listing and the browser's extension UI read these from
		// `_locales`; the popup itself renders from the TypeScript catalogs.
		name: '__MSG_extName__',
		description: '__MSG_extDescription__',
		default_locale: 'en',
		content_security_policy: {
			extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
		},
		permissions: ['storage', 'scripting', 'webNavigation'],
		host_permissions: [
			'http://*/*',
			'https://*/*',
			'https://firefox-settings-attachments.cdn.mozilla.net/*',
		],
		icons: {
			16: '/icon-16.png',
			32: '/icon-32.png',
			48: '/icon-48.png',
			128: '/icon-128.png',
		},
		action: {
			// Chrome has no theme-aware toolbar icons; the light-tile icon is used
			// everywhere. Firefox switches through theme_icons, which keys on the
			// toolbar text color: the dark tile is shown on light themes.
			default_icon: {
				16: '/icon-16.png',
				32: '/icon-32.png',
				48: '/icon-48.png',
				128: '/icon-128.png',
			},
			...(browser === 'firefox'
				? {
						theme_icons: [
							{ light: '/icon-16.png', dark: '/icon-dark-16.png', size: 16 },
							{ light: '/icon-32.png', dark: '/icon-dark-32.png', size: 32 },
							{ light: '/icon-48.png', dark: '/icon-dark-48.png', size: 48 },
							{ light: '/icon-128.png', dark: '/icon-dark-128.png', size: 128 },
						],
					}
				: {}),
		},
		...(browser === 'chrome'
			? {
					permissions: [
						'storage',
						'scripting',
						'webNavigation',
						'offscreen',
						'declarativeNetRequest',
					],
					minimum_chrome_version: '127',
					declarative_net_request: {
						rule_resources: [
							{
								id: 'mozilla_cdn_ua',
								enabled: true,
								path: '/rules/mozilla-cdn-ua.json',
							},
						],
					},
				}
			: {}),
		...(browser === 'firefox'
			? {
					browser_specific_settings: {
						gecko: {
							id: 'glyphlet@vladislav.dev',
							strict_min_version: '149.0',
							// The extension processes everything locally and sends no
							// data anywhere; AMO requires the declaration for new listings.
							data_collection_permissions: {
								required: ['none'],
							},
						},
					},
				}
			: {}),
	}),

	hooks: {
		// The engine smoke page is developer tooling: it accepts caller-provided
		// fetch/report URLs, so a production package must not ship it.
		'entrypoints:found': (wxt, entrypoints) => {
			if (wxt.config.command !== 'build') {
				return;
			}

			const index = entrypoints.findIndex((entrypoint) => entrypoint.name === 'engine-smoke');

			if (index >= 0) {
				entrypoints.splice(index, 1);
			}
		},
		// Every shipped package carries the production license inventory and the
		// verbatim license texts of its bundled dependencies (docs/license.md).
		'build:done': (wxt) => {
			execFileSync(
				process.execPath,
				[join(repoRoot, 'scripts/generate-third-party-notices.mjs'), wxt.config.outDir],
				{ cwd: repoRoot, stdio: 'inherit' },
			);
		},
	},

	webExt: {
		disabled: true,
	},

	// Chromium resolves localhost to 127.0.0.1 while Node prefers ::1, so the
	// default 'localhost' binding is unreachable from the extension in Chrome.
	dev: {
		server: {
			host: '127.0.0.1',
			origin: 'http://127.0.0.1',
		},
	},
});
