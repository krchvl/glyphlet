import { describe, expect, it, vi } from 'vitest';
import type { TranslationRestoreResult } from '@/shared/messaging';
import { createTabTransport } from './tab-routing';
import type { TabsMessageSender } from './tab-routing';
import type { RequestSender } from './sender';
import type { TransportChannel, TransportChannelListener } from './transport';
import { createTransport } from './transport';

// A tab sender the browser would attach to messages delivered from the
// background: it describes the sender, not the receiving tab.
const BACKGROUND_SENDER: RequestSender = {
	extensionId: 'test-extension',
	origin: 'chrome-extension://test-extension',
};

// Simulates the delivery half of tabs.sendMessage: the message reaches only the
// listener registered for the addressed tab and frame pair, and the response the
// content side hands to sendResponse resolves the sender's promise.
function createTabBridge(): {
	addTab: (tabId: number, frameId: number) => TransportChannel;
	tabsSendMessage: TabsMessageSender;
} {
	const frames = new Map<string, Set<TransportChannelListener>>();

	function listenersFor(tabId: number, frameId: number): Set<TransportChannelListener> {
		const key = `${tabId}:${frameId}`;
		const listeners = frames.get(key) ?? new Set<TransportChannelListener>();

		frames.set(key, listeners);

		return listeners;
	}

	return {
		addTab: (tabId, frameId) => ({
			send: () =>
				Promise.reject(
					new Error('Content-to-background delivery is out of scope for this bridge.'),
				),
			onMessage(listener) {
				listenersFor(tabId, frameId).add(listener);

				return () => {
					listenersFor(tabId, frameId).delete(listener);
				};
			},
		}),
		tabsSendMessage: (tabId, message, options) => {
			const listeners = frames.get(`${tabId}:${options.frameId}`);

			if (!listeners || listeners.size === 0) {
				return Promise.reject(
					new Error('Could not establish connection. Receiving end does not exist.'),
				);
			}

			return new Promise((resolve) => {
				queueMicrotask(() => {
					let settled = false;
					let claimed = false;

					const respond = (response: unknown): void => {
						if (settled) {
							return;
						}

						settled = true;
						resolve(response);
					};

					for (const listener of [...listeners]) {
						claimed = listener(message, BACKGROUND_SENDER, respond) === true;

						if (settled || claimed) {
							break;
						}
					}

					if (!settled && !claimed) {
						resolve(undefined);
					}
				});
			});
		},
	};
}

describe('tab routing integration', () => {
	it('delivers a request to the addressed tab and correlates the response', async () => {
		const bridge = createTabBridge();
		const content = createTransport(bridge.addTab(42, 0));
		let senderSeen: RequestSender | undefined;

		content.onRequest('translation.restore', (_payload, context) => {
			senderSeen = context.sender;

			return { restored: true };
		});

		const background = createTabTransport({ tabId: 42 }, { sendMessage: bridge.tabsSendMessage });

		await expect(background.send('translation.restore', { tabId: 42 })).resolves.toEqual({
			restored: true,
		});

		expect(senderSeen).toEqual(BACKGROUND_SENDER);
		expect(senderSeen?.tabId).toBeUndefined();
		expect(senderSeen?.frameId).toBeUndefined();

		background.destroy();
		content.destroy();
	});

	it('does not deliver tab A messages to tab B', async () => {
		const bridge = createTabBridge();
		const tabA = createTransport(bridge.addTab(42, 0));
		const tabB = createTransport(bridge.addTab(7, 0));
		const handlerA = vi.fn((): TranslationRestoreResult => ({ restored: true }));
		const handlerB = vi.fn((): TranslationRestoreResult => ({ restored: false }));

		tabA.onRequest('translation.restore', handlerA);
		tabB.onRequest('translation.restore', handlerB);

		const background = createTabTransport({ tabId: 42 }, { sendMessage: bridge.tabsSendMessage });

		await expect(background.send('translation.restore', { tabId: 42 })).resolves.toEqual({
			restored: true,
		});

		expect(handlerA).toHaveBeenCalledTimes(1);
		expect(handlerB).not.toHaveBeenCalled();

		background.destroy();
		tabA.destroy();
		tabB.destroy();
	});

	it('delivers to the addressed frame only within a tab', async () => {
		const bridge = createTabBridge();
		const frame0 = createTransport(bridge.addTab(42, 0));
		const frame1 = createTransport(bridge.addTab(42, 1));
		const frame2 = createTransport(bridge.addTab(42, 2));
		const handler0 = vi.fn((): TranslationRestoreResult => ({ restored: true }));
		const handler1 = vi.fn((): TranslationRestoreResult => ({ restored: true }));
		const handler2 = vi.fn((): TranslationRestoreResult => ({ restored: true }));

		frame0.onRequest('translation.restore', handler0);
		frame1.onRequest('translation.restore', handler1);
		frame2.onRequest('translation.restore', handler2);

		const background = createTabTransport(
			{ tabId: 42, frameId: 1 },
			{ sendMessage: bridge.tabsSendMessage },
		);

		await expect(
			background.send('translation.restore', { tabId: 42, frameId: 1 }),
		).resolves.toEqual({ restored: true });

		expect(handler1).toHaveBeenCalledTimes(1);
		expect(handler0).not.toHaveBeenCalled();
		expect(handler2).not.toHaveBeenCalled();

		background.destroy();
		frame0.destroy();
		frame1.destroy();
		frame2.destroy();
	});

	it('delivers a targeted event to the addressed tab only', async () => {
		const bridge = createTabBridge();
		const tabA = createTransport(bridge.addTab(42, 0));
		const tabB = createTransport(bridge.addTab(7, 0));
		const listenerA = vi.fn();
		const listenerB = vi.fn();

		tabA.onEvent('translation.progress', listenerA);
		tabB.onEvent('translation.progress', listenerB);

		const background = createTabTransport({ tabId: 42 }, { sendMessage: bridge.tabsSendMessage });

		await background.publish('translation.progress', {
			requestId: 'req-1',
			tabId: 42,
			completed: 1,
			total: 2,
			percentage: 50,
			stage: 'translating',
		});

		expect(listenerA).toHaveBeenCalledTimes(1);
		expect(listenerB).not.toHaveBeenCalled();

		background.destroy();
		tabA.destroy();
		tabB.destroy();
	});

	it('maps a tab without a receiving content script to a retryable transport error', async () => {
		const bridge = createTabBridge();
		const background = createTabTransport({ tabId: 42 }, { sendMessage: bridge.tabsSendMessage });

		await expect(background.send('translation.restore', { tabId: 42 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
			retryable: true,
			details: { failureKind: 'context-unavailable' },
		});

		background.destroy();
	});
});
