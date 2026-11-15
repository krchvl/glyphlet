import { describe, expect, it } from 'vitest';

import type { ScriptingExecuteScript } from '@/background/inject-content-scripts';

import { createBannerRuntimeInjector } from './inject-banner-runtime';

type ExecuteCall = Parameters<ScriptingExecuteScript>[0];

function createExecuteRecorder(): {
	executeScript: ScriptingExecuteScript;
	calls: ExecuteCall[];
} {
	const calls: ExecuteCall[] = [];

	return {
		calls,
		executeScript: async (details) => {
			calls.push(details);

			return [];
		},
	};
}

describe('createBannerRuntimeInjector', () => {
	it('injects only the banner runtime into the isolated world', async () => {
		const recorder = createExecuteRecorder();
		const inject = createBannerRuntimeInjector({ executeScript: recorder.executeScript });

		await inject(7);

		expect(recorder.calls).toEqual([
			{
				target: { tabId: 7 },
				files: ['/banner-runtime.js'],
				world: 'ISOLATED',
			},
		]);
	});
});
