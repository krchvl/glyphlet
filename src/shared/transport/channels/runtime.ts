import type { TransportChannel } from '../types';

/**
 * Channel over WXT's cross-browser `browser.runtime` messaging APIs. Works
 * identically for a Chrome MV3 service worker and a Firefox background
 * script. Async responses use the callback contract (`return true` plus
 * `sendResponse`), which is the only portable form: Chrome's native
 * `runtime.onMessage` does not resolve listener promises.
 *
 * The listener returns `true` only for messages the transport will answer,
 * so it does not claim the response channel of other listeners in the same
 * context. The response is sent exactly once; repeated respond calls are
 * ignored.
 */
export function createRuntimeChannel(): TransportChannel {
	return {
		send(message) {
			return browser.runtime.sendMessage(message);
		},
		onMessage(listener) {
			const runtimeListener = (
				rawMessage: unknown,
				_sender: unknown,
				sendResponse: (response: unknown) => void,
			): boolean => {
				let responded = false;

				const respond = (responseMessage: unknown): void => {
					if (responded) {
						return;
					}

					responded = true;
					sendResponse(responseMessage);
				};

				const willRespond = listener(rawMessage, respond) === true;

				return willRespond || responded;
			};

			browser.runtime.onMessage.addListener(runtimeListener);

			return () => {
				browser.runtime.onMessage.removeListener(runtimeListener);
			};
		},
	};
}
