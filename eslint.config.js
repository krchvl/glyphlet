import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import wxtAutoImports from './.wxt/eslint-auto-imports.mjs';

export default defineConfig([
	{
		ignores: [
			'node_modules/**',
			'.output/**',
			'.wxt/**',
			'coverage/**',
			'.cache/**',
			// Fetched third-party engine artifacts, verified by scripts/fetch-engine-artifacts.mjs.
			'public/engine/**',
		],
	},

	wxtAutoImports,

	{
		files: ['**/*.{js,mjs,cjs,jsx,ts,tsx}'],
		extends: [js.configs.recommended],
	},

	{
		files: ['scripts/**/*.mjs'],
		languageOptions: {
			globals: {
				...globals.node,
			},
		},
	},

	{
		files: ['**/*.{ts,tsx}'],
		extends: [tseslint.configs.recommended],
		rules: {
			'no-undef': 'off',
			// Isolating empty catch blocks are an intentional pattern (transport event
			// delivery, best-effort cleanup guards); comments there would only restate
			// the documented contract.
			'no-empty': ['error', { allowEmptyCatch: true }],
		},
	},

	{
		files: ['src/**/*.{js,jsx,ts,tsx}'],
		rules: {
			'no-console': 'error',
		},
	},

	{
		files: ['**/*.{jsx,tsx}'],
		extends: [
			react.configs.flat.recommended,
			react.configs.flat['jsx-runtime'],
			reactHooks.configs.flat.recommended,
		],
		settings: {
			react: {
				version: 'detect',
			},
		},
		languageOptions: {
			globals: {
				...globals.browser,
			},
		},
	},

	{
		// Every user-visible string comes from the message catalogs
		// (`src/shared/i18n`), so a literal in JSX text cannot be translated.
		// Only separators, arrows and the untranslated product name are allowed.
		files: ['src/**/*.tsx'],
		ignores: ['**/*.test.tsx'],
		plugins: {
			react,
		},
		rules: {
			'react/jsx-no-literals': [
				'error',
				{
					noStrings: true,
					allowedStrings: ['—', '→', '·', '%', '/', 'Glyphlet'],
					ignoreProps: true,
				},
			],
		},
	},

	{
		files: ['**/*.{jsx,tsx}'],
		plugins: {
			'react-refresh': reactRefresh,
		},
		rules: {
			'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
		},
	},
]);
