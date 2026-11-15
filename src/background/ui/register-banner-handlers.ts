import type { MessageRouter } from '@/background/message-router';
import type { ResolvedActiveTab } from '@/background/tabs/active-tab';
import type { UiBannerShowResult } from '@/shared/messaging';

import type { BannerRuntimeInjector } from './inject-banner-runtime';

export type BannerHandlerOptions = {
	resolveActiveTab: () => Promise<ResolvedActiveTab>;
	injectBannerRuntime: BannerRuntimeInjector;
};

export function createBannerHandlerRegistration(
	options: BannerHandlerOptions,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('ui.banner.show', () => showBanner(options));
	};
}

async function showBanner(options: BannerHandlerOptions): Promise<UiBannerShowResult> {
	const { tabId } = await options.resolveActiveTab();

	if (tabId === null) {
		return { shown: false, tabId: null, reason: 'no-tab' };
	}

	try {
		await options.injectBannerRuntime(tabId);

		return { shown: true, tabId };
	} catch {
		return { shown: false, tabId, reason: 'injection-failed' };
	}
}
