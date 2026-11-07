import type { DeliveryFailureKind } from '../transport';
import { matchDeliveryFailureKind } from './adapter';
import type { MessagingAdapter } from './adapter';

const DELIVERY_FAILURE_PATTERNS: ReadonlyArray<readonly [RegExp, DeliveryFailureKind]> = [
	[/extension context invalidated/, 'context-invalidated'],
	[/receiving end does not exist/, 'context-unavailable'],
	[/message port closed/, 'response-channel-closed'],
	[/message manager disconnected/, 'response-channel-closed'],
];

export function createFirefoxAdapter(): MessagingAdapter {
	return {
		id: 'firefox',
		sendMessage(message) {
			return browser.runtime.sendMessage(message);
		},
		addMessageListener(listener) {
			browser.runtime.onMessage.addListener(listener);

			return () => {
				browser.runtime.onMessage.removeListener(listener);
			};
		},
		classifyDeliveryError(cause) {
			return matchDeliveryFailureKind(cause, DELIVERY_FAILURE_PATTERNS);
		},
	};
}
