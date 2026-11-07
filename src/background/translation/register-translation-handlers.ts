import type { MessageRouter } from '@/background/message-router';
import type { TranslationService } from './translation-service';

// TODO: Wire this registration into the background entrypoint once senders can be
// authorized (issue #57), and register translation.restore after tab/frame-addressed
// Background→Content delivery exists (background.md §5).
export function createTranslationHandlerRegistration(
	service: TranslationService,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('translation.start', (payload, context) =>
			service.start(payload, { requestId: context.requestId }),
		);
		router.registerHandler('translation.cancel', (payload) => service.cancel(payload));
	};
}
