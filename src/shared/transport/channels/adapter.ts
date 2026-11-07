import { TransportDeliveryError } from '../errors';
import { normalizeMessageSender } from '../sender';
import type { RequestSender } from '../sender';
import type { DeliveryFailureKind, MessagingAdapterId, TransportChannel } from '../types';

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
	// The browser-provided sender is unforgeable; private channels can use it to
	// accept only known senders. Untrusted messages are not forwarded and stay
	// unanswered, which the sender observes as a missing response. The predicate
	// receives the normalized sender extracted from the raw runtime metadata.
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
				} catch {
					// A failing listener must not claim the response channel: the sender
					// observes the missing response instead of a hanging request.
				}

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

function describeErrorCause(cause: unknown): string {
	let description = '';

	if (cause instanceof Error) {
		description = cause.message;
	} else if (typeof cause === 'string') {
		description = cause;
	}

	return description.toLowerCase().replace(/\s+/g, ' ');
}
