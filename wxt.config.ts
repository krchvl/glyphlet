import { defineConfig } from 'wxt';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
	srcDir: 'src',
	modules: ['@wxt-dev/module-react'],

	manifest: {
		name: 'Glyphlet',
		description: 'A lightweight browser extension for private, local webpage translation.',
		content_security_policy: {
			extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
		},
	},

	webExt: {
		disabled: true,
	},
});
