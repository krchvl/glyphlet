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
// listeners registered for the addressed tab, and the response the content side
// hands to sendResponse resolves the sender's promise.
function createTabBridge(): {
	addTab: (tabId: number) => TransportChannel;
	tabsSendMessage: TabsMessageSender;
} {
	const tabs = new Map<number, Set<TransportChannelListener>>();

	function listenersFor(tabId: number): Set<TransportChannelListener> {
		const listeners = tabs.get(tabId) ?? new Set<TransportChannelListener>();

		tabs.set(tabId, listeners);

		return listeners;
	}

	return {
		addTab: (tabId) => ({
			send: () =>
				Promise.reject(
					new Error('Content-to-background delivery is out of scope for this bridge.'),
				),
			onMessage(listener) {
				listenersFor(tabId).add(listener);

				return () => {
					listenersFor(tabId).delete(listener);
				};
			},
		}),
		tabsSendMessage: (tabId, message) => {
			const listeners = tabs.get(tabId);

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
		const content = createTransport(bridge.addTab(42));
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
		const tabA = createTransport(bridge.addTab(42));
		const tabB = createTransport(bridge.addTab(7));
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

	it('delivers a targeted event to the addressed tab only', async () => {
		const bridge = createTabBridge();
		const tabA = createTransport(bridge.addTab(42));
		const tabB = createTransport(bridge.addTab(7));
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
