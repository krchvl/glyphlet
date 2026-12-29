import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// Two suites replace a module with `vi.mock` and then assert on the stubs. With shared workers the
// mock registry is not reset between files, so the real module is already evaluated and the mock
// never applies. They keep per-file isolation; everything else reuses workers, which is what makes
// the suite fast on a machine with few cores.
const MOCKING_SUITES = [
	'src/background/element-rules/register-element-rule-handlers.test.ts',
	'src/background/ui/page-controls.test.ts',
];

const project = { include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'] };

const sharedWorker = {
	isolate: false,
};

export default defineConfig({
	plugins: [WxtVitest()],
	test: {
		setupFiles: ['./vitest.setup.ts'],
		// jest-dom registers its matchers through the expect instance it imports from "vitest". When
		// the package is externalized it loads outside the test module graph and extends a different
		// instance, so every DOM matcher disappears as "Invalid Chai property".
		server: { deps: { inline: ['@testing-library/jest-dom'] } },
		projects: [
			{
				test: {
					...sharedWorker,
					name: 'shared-worker',
					...project,
					exclude: MOCKING_SUITES.map((file) => `**/${file}`),
				},
			},
			{
				test: { name: 'isolated-mocks', ...project, include: MOCKING_SUITES },
			},
		],
	},
});
