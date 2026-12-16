import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
	plugins: [WxtVitest()],
	test: {
		setupFiles: ['./vitest.setup.ts'],
		// jest-dom registers its matchers through the expect instance it imports from "vitest". When
		// the package is externalized it loads outside the test module graph and extends a different
		// instance, so every DOM matcher disappears as "Invalid Chai property".
		server: { deps: { inline: ['@testing-library/jest-dom'] } },
	},
});
