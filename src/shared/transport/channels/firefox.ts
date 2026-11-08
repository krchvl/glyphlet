import type { MessagingAdapter } from './adapter';
import { createDeliveryFailureClassifier } from './delivery-failures';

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
		classifyDeliveryError: createDeliveryFailureClassifier('firefox'),
	};
}
