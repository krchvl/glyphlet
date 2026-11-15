import type { ScriptingExecuteScript } from '@/background/inject-content-scripts';

export type BannerRuntimeInjector = (tabId: number) => Promise<void>;

export type BannerRuntimeInjectionDependencies = {
	executeScript: ScriptingExecuteScript;
};

export function createBannerRuntimeInjector(
	deps: BannerRuntimeInjectionDependencies,
): BannerRuntimeInjector {
	return async (tabId: number): Promise<void> => {
		await deps.executeScript({
			target: { tabId },
			files: ['/banner-runtime.js'],
			world: 'ISOLATED',
		});
	};
}
