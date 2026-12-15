export type BrowserInfo = { name: string; version: string };

export type GetBrowserInfo = () => Promise<BrowserInfo | undefined>;

export type ScriptingExecuteScript = (
	details: Parameters<typeof browser.scripting.executeScript>[0],
) => Promise<unknown>;

export type ContentScriptInjector = (tabId: number) => Promise<void>;

export const MIN_MAIN_WORLD_FIREFOX_VERSION = 128;

export type ContentScriptInjectionDependencies = {
	executeScript: ScriptingExecuteScript;
	getBrowserInfo?: GetBrowserInfo;
};

// `world: 'MAIN'` in scripting.executeScript is supported by Chrome since 111
// and by Firefox since 128. Without the probe (Chrome) MAIN is assumed; older
// Firefox skips the SPA hook and falls back to popstate/mutation URL tracking.
export const defaultGetBrowserInfo: GetBrowserInfo = async () => {
	const info = (browser.runtime as { getBrowserInfo?: GetBrowserInfo }).getBrowserInfo;

	if (typeof info !== 'function') {
		return undefined;
	}

	return await info.call(browser.runtime);
};

export function createContentScriptInjector(
	deps: ContentScriptInjectionDependencies,
): ContentScriptInjector {
	return async (tabId: number): Promise<void> => {
		if (await supportsMainWorldInjection(deps.getBrowserInfo)) {
			await deps.executeScript({
				target: { tabId },
				files: ['/spa-hook.js'],
				world: 'MAIN',
			});
		}

		await deps.executeScript({
			target: { tabId },
			files: ['/content-runtime.js'],
			world: 'ISOLATED',
		});
	};
}

async function supportsMainWorldInjection(getBrowserInfo?: GetBrowserInfo): Promise<boolean> {
	const info = await getBrowserInfo?.();

	if (info === undefined) {
		return true;
	}

	if (info.name !== 'Firefox') {
		return true;
	}

	const major = Number.parseInt(info.version, 10);

	return Number.isNaN(major) === false && major >= MIN_MAIN_WORLD_FIREFOX_VERSION;
}
