import { describe, expect, it, vi } from 'vitest';

import { TransportDeliveryError } from '../transport';
import type { DeliveryFailureKind } from '../transport';
import { createAdapterChannel } from './adapter';
import type { MessagingAdapter, RawRuntimeListener } from './adapter';

type StubAdapter = {
	adapter: MessagingAdapter;
	state: { removedCount: number };
	deliver: (
		message: unknown,
		sendResponse: (response: unknown) => void,
		sender?: unknown,
	) => boolean;
};

function createStubAdapter(
	options: { deliveryFailure?: unknown; deliveryFailureKind?: DeliveryFailureKind } = {},
): StubAdapter {
	let runtimeListener: RawRuntimeListener | undefined;
	const state = { removedCount: 0 };

	const adapter: MessagingAdapter = {
		id: 'chrome',
		sendMessage() {
			if (options.deliveryFailure !== undefined) {
				return Promise.reject(options.deliveryFailure);
			}

			return Promise.resolve(undefined);
		},
		addMessageListener(listener) {
			runtimeListener = listener;

			return () => {
				state.removedCount += 1;
			};
		},
		classifyDeliveryError() {
			return options.deliveryFailureKind ?? 'unknown';
		},
	};

	return {
		adapter,
		state,
		deliver(message, sendResponse, sender: unknown = undefined) {
			if (!runtimeListener) {
				return false;
			}

			return runtimeListener(message, sender, sendResponse) === true;
		},
	};
}

describe('createAdapterChannel', () => {
	describe('send', () => {
		it('resolves with the value resolved by the adapter', async () => {
			const { adapter } = createStubAdapter();
			const channel = createAdapterChannel(adapter);

			await expect(channel.send({ type: 'request' })).resolves.toBeUndefined();
		});

		it('wraps a delivery failure into a TransportDeliveryError', async () => {
			const { adapter } = createStubAdapter({
				deliveryFailure: new Error('boom'),
				deliveryFailureKind: 'context-unavailable',
			});
			const channel = createAdapterChannel(adapter);

			const cause: unknown = await channel.send({}).then(
				() => null,
				(error: unknown) => error,
			);

			expect(cause).toBeInstanceOf(TransportDeliveryError);
			expect(cause).toMatchObject({
				kind: 'context-unavailable',
				browser: 'chrome',
				message: expect.stringContaining('boom'),
			});
		});
	});

	describe('onMessage', () => {
		it('sends the response exactly once when respond is called repeatedly', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);
			const sendResponse = vi.fn();

			channel.onMessage((_message, _sender, respond) => {
				respond('first');
				respond('second');

				return false;
			});

			const claimed = deliver('request', sendResponse);

			expect(claimed).toBe(true);
			expect(sendResponse).toHaveBeenCalledTimes(1);
			expect(sendResponse).toHaveBeenCalledWith('first');
		});

		it('claims the response channel only when the listener returns true', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);
			const sendResponse = vi.fn();

			channel.onMessage(() => true);

			expect(deliver('request', sendResponse)).toBe(true);
			expect(sendResponse).not.toHaveBeenCalled();
		});

		it('does not claim the response channel for an unanswered message', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);
			const sendResponse = vi.fn();

			channel.onMessage(() => undefined);

			expect(deliver('request', sendResponse)).toBe(false);
			expect(sendResponse).not.toHaveBeenCalled();
		});

		it('claims the response channel when respond was called synchronously', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);
			const sendResponse = vi.fn();

			channel.onMessage((_message, _sender, respond) => {
				respond('done');

				return false;
			});

			expect(deliver('request', sendResponse)).toBe(true);
			expect(sendResponse).toHaveBeenCalledWith('done');
		});

		it('delivers a response sent asynchronously after claiming the channel', async () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);
			const sendResponse = vi.fn();

			channel.onMessage((_message, _sender, respond) => {
				setTimeout(() => respond('later'), 0);

				return true;
			});

			expect(deliver('request', sendResponse)).toBe(true);

			await new Promise((resolve) => setTimeout(resolve, 10));

			expect(sendResponse).toHaveBeenCalledWith('later');
		});

		it('does not claim the response channel when the listener throws before responding', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);
			const sendResponse = vi.fn();

			channel.onMessage(() => {
				throw new Error('listener failed');
			});

			expect(deliver('request', sendResponse)).toBe(false);
			expect(sendResponse).not.toHaveBeenCalled();
		});

		it('keeps the claimed response channel when the listener throws after responding', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);
			const sendResponse = vi.fn();

			channel.onMessage((_message, _sender, respond) => {
				respond('done');
				throw new Error('listener failed');
			});

			expect(deliver('request', sendResponse)).toBe(true);
			expect(sendResponse).toHaveBeenCalledTimes(1);
		});

		it('removes the runtime listener on unsubscribe', () => {
			const { adapter, state } = createStubAdapter();
			const channel = createAdapterChannel(adapter);

			const unsubscribe = channel.onMessage(() => true);

			expect(state.removedCount).toBe(0);

			unsubscribe();

			expect(state.removedCount).toBe(1);
		});
	});

	describe('sender handling', () => {
		const RAW_CONTENT_SCRIPT_SENDER = {
			id: 'extension-id',
			origin: 'https://page.example',
			url: 'https://page.example/article',
			tab: { id: 42 },
			frameId: 3,
		};

		it('forwards the normalized browser sender to the listener', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);

			let receivedSender: unknown = 'not-delivered';

			channel.onMessage((_message, sender) => {
				receivedSender = sender;

				return false;
			});

			deliver('request', () => {}, RAW_CONTENT_SCRIPT_SENDER);

			expect(receivedSender).toEqual({
				extensionId: 'extension-id',
				origin: 'https://page.example',
				url: 'https://page.example/article',
				tabId: 42,
				frameId: 3,
			});
		});

		it('passes the normalized sender to the trusted-sender predicate', () => {
			const { adapter, deliver } = createStubAdapter();
			const isTrustedSender = vi.fn(() => true);
			const channel = createAdapterChannel(adapter, { isTrustedSender });

			channel.onMessage(() => false);

			deliver('request', () => {}, RAW_CONTENT_SCRIPT_SENDER);

			expect(isTrustedSender).toHaveBeenCalledWith({
				extensionId: 'extension-id',
				origin: 'https://page.example',
				url: 'https://page.example/article',
				tabId: 42,
				frameId: 3,
			});
		});

		it('does not forward messages from untrusted senders', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter, { isTrustedSender: () => false });
			const sendResponse = vi.fn();

			const listener = vi.fn(() => true);
			channel.onMessage(listener);

			const claimed = deliver('request', sendResponse, RAW_CONTENT_SCRIPT_SENDER);

			expect(claimed).toBe(false);
			expect(listener).not.toHaveBeenCalled();
			expect(sendResponse).not.toHaveBeenCalled();
		});

		it('delivers an undefined sender for senders the browser did not provide', () => {
			const { adapter, deliver } = createStubAdapter();
			const channel = createAdapterChannel(adapter);

			let receivedSender: unknown = 'not-delivered';

			channel.onMessage((_message, sender) => {
				receivedSender = sender;

				return false;
			});

			deliver('request', () => {});

			expect(receivedSender).toBeUndefined();
		});
	});
});
