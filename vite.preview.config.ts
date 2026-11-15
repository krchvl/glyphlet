import { fileURLToPath, URL } from 'node:url';

export default {
	esbuild: {
		jsx: 'automatic',
	},
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	server: {
		host: '127.0.0.1',
		port: 5173,
		strictPort: true,
	},
};
