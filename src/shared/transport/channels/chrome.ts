import type { MessagingAdapter } from './adapter';
import { createDeliveryFailureClassifier } from './delivery-failures';

export function createChromeAdapter(): MessagingAdapter {
	return {
		id: 'chrome',
		sendMessage(message) {
			return browser.runtime.sendMessage(message);
		},
		addMessageListener(listener) {
			browser.runtime.onMessage.addListener(listener);

			return () => {
				browser.runtime.onMessage.removeListener(listener);
			};
		},
		classifyDeliveryError: createDeliveryFailureClassifier('chrome'),
	};
}
