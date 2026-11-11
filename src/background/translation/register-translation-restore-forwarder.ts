import type { MessageRouter } from '@/background/message-router';
import { createTabTransport } from '@/shared/transport';
import type { TabsMessageSender } from '@/shared/transport';

export type TranslationRestoreForwarderOptions = {
	sendMessage?: TabsMessageSender;
};

// The content script owns restoration, so Background forwards the request to
// the addressed tab and frame and relays the content-side verdict unchanged.
// Delivery failures propagate to the caller instead of being masked as a
// successful restore.
export function createTranslationRestoreForwarder(
	options: TranslationRestoreForwarderOptions = {},
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('translation.restore', (payload) => {
			const transport = createTabTransport(payload, { sendMessage: options.sendMessage });

			return transport.send('translation.restore', payload).finally(() => transport.destroy());
		});
	};
}
