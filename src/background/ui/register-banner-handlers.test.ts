import { describe, expect, it, vi } from 'vitest';

import type { MessageRouter } from '@/background/message-router';
import type { UiBannerShowResult } from '@/shared/messaging';

import { createBannerHandlerRegistration } from './register-banner-handlers';

type BannerHandler = () => Promise<UiBannerShowResult>;

function createRouterHarness(): {
	router: MessageRouter;
	getHandler: () => BannerHandler;
} {
	let handler: BannerHandler | null = null;
	const router = {
		registerHandler: (type: string, nextHandler: unknown) => {
			if (type === 'ui.banner.show') {
				handler = nextHandler as BannerHandler;
			}

			return () => {};
		},
		publish: async () => {},
		destroy: () => {},
	} as unknown as MessageRouter;

	return {
		router,
		getHandler: () => {
			if (!handler) {
				throw new Error('The banner handler was not registered.');
			}

			return handler;
		},
	};
}

describe('createBannerHandlerRegistration', () => {
	it('resolves the active tab and injects the banner runtime', async () => {
		const harness = createRouterHarness();
		const injectBannerRuntime = vi.fn(async () => {});

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: 7 }),
			injectBannerRuntime,
		})(harness.router);

		await expect(harness.getHandler()()).resolves.toEqual({ shown: true, tabId: 7 });
		expect(injectBannerRuntime).toHaveBeenCalledWith(7);
	});

	it('reports no active tab without injecting', async () => {
		const harness = createRouterHarness();
		const injectBannerRuntime = vi.fn(async () => {});

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: null }),
			injectBannerRuntime,
		})(harness.router);

		await expect(harness.getHandler()()).resolves.toEqual({
			shown: false,
			tabId: null,
			reason: 'no-tab',
		});
		expect(injectBannerRuntime).not.toHaveBeenCalled();
	});

	it('maps injection failures to a structured result', async () => {
		const harness = createRouterHarness();
		const injectBannerRuntime = vi.fn(async () => {
			throw new Error('Cannot access the page.');
		});

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: 7 }),
			injectBannerRuntime,
		})(harness.router);

		await expect(harness.getHandler()()).resolves.toEqual({
			shown: false,
			tabId: 7,
			reason: 'injection-failed',
		});
	});
});
