import { validateTabFrameFields } from '@/shared/messaging';
import type { MessagingAdapterId, Transport, TransportChannel } from './transport';
import { TransportDeliveryError, createTransport } from './transport';
import { createDeliveryFailureClassifier } from './channels/delivery-failures';

export type MessageTarget = {
	tabId: number;
	frameId?: number;
	documentId?: string;
};

// The delivery half of the channel. Injectable so tests can run without a
// fake-browser implementation of tabs.sendMessage.
export type TabsMessageSender = (
	tabId: number,
	message: unknown,
	options: { frameId: number; documentId?: string },
) => Promise<unknown>;

export type TabRoutingOptions = {
	sendMessage?: TabsMessageSender;
};

export type OutboundTransport = Pick<Transport, 'send' | 'publish' | 'destroy'>;

const TOP_FRAME_ID = 0;

const defaultTabsMessageSender: TabsMessageSender = (tabId, message, options) =>
	browser.tabs.sendMessage(tabId, message, options);

export function createTabChannel(
	target: MessageTarget,
	options: TabRoutingOptions = {},
): TransportChannel {
	const validTarget = validateMessageTarget(target);
	const browserId = selectBrowserId();
	const classifyDeliveryError = createDeliveryFailureClassifier(browserId);
	const sendMessage = options.sendMessage ?? defaultTabsMessageSender;

	return {
		send(message) {
			return sendMessage(validTarget.tabId, message, {
				frameId: validTarget.frameId ?? TOP_FRAME_ID,
				...(target.documentId === undefined ? {} : { documentId: target.documentId }),
			}).catch((cause) => {
				throw new TransportDeliveryError(browserId, classifyDeliveryError(cause), cause);
			});
		},
		// Background contexts cannot receive tabs-addressed messages; responses
		// arrive through the send promise, so the channel has no receiving half.
		onMessage: () => () => {},
	};
}

export function createTabTransport(
	target: MessageTarget,
	options: TabRoutingOptions = {},
): OutboundTransport {
	const validTarget = validateMessageTarget(target);
	const transport = createTransport(createTabChannel(validTarget, options));

	return {
		send(type, payload, sendOptions) {
			assertTargetMatchesPayload(validTarget, payload);

			return transport.send(type, payload, sendOptions);
		},
		publish(type, payload) {
			assertTargetMatchesPayload(validTarget, payload);

			return transport.publish(type, payload);
		},
		destroy() {
			transport.destroy();
		},
	};
}

function validateMessageTarget(target: MessageTarget): MessageTarget {
	const validated = validateTabFrameFields(target);

	if (!validated.success) {
		throw new Error(validated.error.message);
	}

	if (
		target.documentId !== undefined &&
		(typeof target.documentId !== 'string' || target.documentId.trim() === '')
	) {
		throw new Error('documentId must be a non-empty string.');
	}

	return {
		...validated.data,
		...(target.documentId === undefined ? {} : { documentId: target.documentId }),
	};
}

// Addressable payloads carry their own tab/frame addressing (protocol.md §6.1,
// §7.1). A payload that disagrees with the channel target would be delivered to
// the target while claiming otherwise, so the mismatch fails fast.
function assertTargetMatchesPayload(target: MessageTarget, payload: unknown): void {
	if (typeof payload !== 'object' || payload === null || !('tabId' in payload)) {
		return;
	}

	const frameId = 'frameId' in payload ? payload.frameId : undefined;

	if (
		payload.tabId !== target.tabId ||
		(frameId ?? TOP_FRAME_ID) !== (target.frameId ?? TOP_FRAME_ID)
	) {
		throw new Error(
			`Payload addressing (tabId ${String(payload.tabId)}, frameId ${String(frameId ?? TOP_FRAME_ID)}) does not match the channel target (tabId ${target.tabId}, frameId ${target.frameId ?? TOP_FRAME_ID}).`,
		);
	}
}

function selectBrowserId(): MessagingAdapterId {
	const target = import.meta.env.BROWSER;

	if (target === 'chrome' || target === 'firefox') {
		return target;
	}

	throw new Error(`Unsupported browser build target: ${String(target)}`);
}
