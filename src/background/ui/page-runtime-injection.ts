import type { ContentScriptInjector, ScriptingExecuteScript } from '../inject-content-scripts';

export type PageRuntimeMode = 'automatic' | 'manual';

export const BANNER_MODE_GLOBAL = '__glyphletBannerMode';

export type PageRuntimeInjector = (tabId: number, mode: PageRuntimeMode) => Promise<void>;

export function createPageRuntimeInjector(deps: {
	injectContentScripts: ContentScriptInjector;
	executeScript: ScriptingExecuteScript;
}): PageRuntimeInjector {
	return async (tabId, mode) => {
		await deps.executeScript({
			target: { tabId },
			world: 'ISOLATED',
			func: (nextMode: string) => {
				(globalThis as { __glyphletBannerMode?: string }).__glyphletBannerMode = nextMode;
			},
			args: [mode],
		});

		await deps.injectContentScripts(tabId);
	};
}
