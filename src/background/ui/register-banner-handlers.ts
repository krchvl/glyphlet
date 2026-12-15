import type { MessageRouter } from '@/background/message-router';
import type { ResolvedActiveTab } from '@/background/tabs/active-tab';
import type { UiBannerShowResult } from '@/shared/messaging';

import type { PageRuntimeInjector } from './page-runtime-injection';

export type BannerHandlerOptions = {
	resolveActiveTab: () => Promise<ResolvedActiveTab>;
	injectPageRuntime: PageRuntimeInjector;
	sendReveal: (tabId: number) => Promise<boolean>;
	syncOpenTabs: () => Promise<number>;
};

export function createBannerHandlerRegistration(
	options: BannerHandlerOptions,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('ui.banner.show', () => showBanner(options));
		router.registerHandler('ui.banner.sync', async () => ({
			synced: await options.syncOpenTabs(),
		}));
	};
}

async function showBanner(options: BannerHandlerOptions): Promise<UiBannerShowResult> {
	const { tabId } = await options.resolveActiveTab();

	if (tabId === null) {
		return { shown: false, tabId: null, reason: 'no-tab' };
	}

	try {
		await options.injectPageRuntime(tabId, 'manual');

		if (!(await options.sendReveal(tabId))) {
			return { shown: false, tabId, reason: 'injection-failed' };
		}

		return { shown: true, tabId };
	} catch {
		return { shown: false, tabId, reason: 'injection-failed' };
	}
}
