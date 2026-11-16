import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
	srcDir: 'src',
	modules: ['@wxt-dev/module-react'],

	manifest: ({ browser }) => ({
		name: 'Glyphlet',
		description: 'A lightweight browser extension for private, local webpage translation.',
		content_security_policy: {
			extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
		},
		permissions: ['storage', 'scripting'],
		host_permissions: [
			'http://*/*',
			'https://*/*',
			'https://firefox-settings-attachments.cdn.mozilla.net/*',
		],
		...(browser === 'chrome'
			? {
					permissions: ['storage', 'scripting', 'offscreen', 'declarativeNetRequest'],
					minimum_chrome_version: '109',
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
	}),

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
