import { describe, expect, it, vi } from 'vitest';

import type { MessageRouter } from '@/background/message-router';

import { createBannerHandlerRegistration } from './register-banner-handlers';

function createRouter() {
	const handlers = new Map<string, (payload: unknown, context: unknown) => unknown>();
	const router = {
		registerHandler: vi.fn(
			(type: string, handler: (payload: unknown, context: unknown) => unknown) => {
				handlers.set(type, handler);

				return () => handlers.delete(type);
			},
		),
	} as unknown as MessageRouter;

	return { router, handlers };
}

describe('createBannerHandlerRegistration', () => {
	it('injects in manual mode and confirms the reveal', async () => {
		const { router, handlers } = createRouter();
		const injectPageRuntime = vi.fn(async () => undefined);
		const sendReveal = vi.fn(async () => true);

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: 7 }),
			injectPageRuntime,
			sendReveal,
			syncOpenTabs: async () => 0,
		})(router);

		await expect(handlers.get('ui.banner.show')!({}, {})).resolves.toEqual({
			shown: true,
			tabId: 7,
		});
		expect(injectPageRuntime).toHaveBeenCalledWith(7, 'manual');
		expect(sendReveal).toHaveBeenCalledWith(7);
	});

	it('reports no-tab, injection failures and reveal failures', async () => {
		const noTab = createRouter();

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: null }),
			injectPageRuntime: vi.fn(),
			sendReveal: vi.fn(),
			syncOpenTabs: async () => 0,
		})(noTab.router);

		await expect(noTab.handlers.get('ui.banner.show')!({}, {})).resolves.toEqual({
			shown: false,
			tabId: null,
			reason: 'no-tab',
		});

		const failed = createRouter();

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: 7 }),
			injectPageRuntime: async () => {
				throw new Error('Restricted page.');
			},
			sendReveal: vi.fn(),
			syncOpenTabs: async () => 0,
		})(failed.router);

		await expect(failed.handlers.get('ui.banner.show')!({}, {})).resolves.toEqual({
			shown: false,
			tabId: 7,
			reason: 'injection-failed',
		});

		const unrevealed = createRouter();

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: 7 }),
			injectPageRuntime: async () => undefined,
			sendReveal: async () => false,
			syncOpenTabs: async () => 0,
		})(unrevealed.router);

		await expect(unrevealed.handlers.get('ui.banner.show')!({}, {})).resolves.toEqual({
			shown: false,
			tabId: 7,
			reason: 'injection-failed',
		});
	});

	it('reports how many open tabs were synchronized', async () => {
		const { router, handlers } = createRouter();
		const syncOpenTabs = vi.fn(async () => 4);

		createBannerHandlerRegistration({
			resolveActiveTab: async () => ({ tabId: 7 }),
			injectPageRuntime: vi.fn(),
			sendReveal: vi.fn(),
			syncOpenTabs,
		})(router);

		await expect(handlers.get('ui.banner.sync')!({}, {})).resolves.toEqual({ synced: 4 });
		expect(syncOpenTabs).toHaveBeenCalledTimes(1);
	});
});
