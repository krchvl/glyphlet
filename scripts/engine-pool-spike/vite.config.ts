import { fileURLToPath, URL } from 'node:url';

// Harness-only build config. The engine glue must load inside a classic worker because
// EngineRuntime uses importScripts, which module workers do not provide; Vite serves module
// workers in dev mode regardless of worker.format, so the harness is built and served statically.
// This mirrors the shipped extension, where WXT builds the same worker as a classic script.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

export default {
	root: repoRoot,
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('../../src', import.meta.url)),
		},
	},
	worker: {
		format: 'iife',
	},
	base: '/',
	build: {
		outDir: '.cache/engine-pool-spike',
		emptyOutDir: true,
		target: 'esnext',
		rollupOptions: {
			input: fileURLToPath(new URL('../../scripts/engine-pool-spike/page.html', import.meta.url)),
		},
	},
};
