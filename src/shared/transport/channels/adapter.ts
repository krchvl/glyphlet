import { TransportDeliveryError } from '../transport';
import { normalizeMessageSender } from '../sender';
import type { RequestSender } from '../sender';
import type { DeliveryFailureKind, MessagingAdapterId, TransportChannel } from '../transport';

export type MessagingAdapter = {
	readonly id: MessagingAdapterId;
	sendMessage(message: unknown): Promise<unknown>;
	addMessageListener(listener: RawRuntimeListener): () => void;
	classifyDeliveryError(cause: unknown): DeliveryFailureKind;
};

export type RawRuntimeListener = (
	message: unknown,
	sender: unknown,
	sendResponse: (response: unknown) => void,
) => boolean | void;

export type AdapterChannelOptions = {
	isTrustedSender?: (sender: RequestSender | undefined) => boolean;
};

export function createAdapterChannel(
	adapter: MessagingAdapter,
	options: AdapterChannelOptions = {},
): TransportChannel {
	return {
		send(message) {
			return adapter.sendMessage(message).catch((cause: unknown) => {
				throw new TransportDeliveryError(adapter.id, adapter.classifyDeliveryError(cause), cause);
			});
		},
		onMessage(listener) {
			const runtimeListener: RawRuntimeListener = (
				rawMessage: unknown,
				rawSender: unknown,
				sendResponse: (response: unknown) => void,
			): boolean => {
				const sender = normalizeMessageSender(rawSender);

				if (options.isTrustedSender && !options.isTrustedSender(sender)) {
					return false;
				}

				let responded = false;

				const respond = (responseMessage: unknown): void => {
					if (responded) {
						return;
					}

					responded = true;
					sendResponse(responseMessage);
				};

				let willRespond = false;

				try {
					willRespond = listener(rawMessage, sender, respond) === true;
				} catch {}

				return willRespond || responded;
			};

			return adapter.addMessageListener(runtimeListener);
		},
	};
}

export function matchDeliveryFailureKind(
	cause: unknown,
	patterns: ReadonlyArray<readonly [RegExp, DeliveryFailureKind]>,
): DeliveryFailureKind {
	const description = describeErrorCause(cause);

	for (const [pattern, kind] of patterns) {
		if (pattern.test(description)) {
			return kind;
		}
	}

	return 'unknown';
}

// Wraps a channel for send-only use: responses arrive through the send promise,
// and no message listener is registered. Background senders (the engine host
// adapter, the offscreen zstd decoder host) use this to coexist with the
// MessageRouter's listener on the same runtime events.
export function createSendOnlyChannel(channel: TransportChannel): TransportChannel {
	return {
		send: (message) => channel.send(message),
		onMessage: () => () => {},
	};
}

function describeErrorCause(cause: unknown): string {
	let description = '';

	if (cause instanceof Error) {
		description = cause.message;
	} else if (typeof cause === 'string') {
		description = cause;
	}

	return description.toLowerCase().replace(/\s+/g, ' ');
}
