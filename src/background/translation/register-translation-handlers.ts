import type { MessageRouter } from '@/background/message-router';
import type { TranslationService } from './translation-service';

// translation.restore stays unregistered until Background→Content delivery with
// tab/frame addressing exists (background.md §5), and the registration itself is
// wired into the background entrypoint only once sender authorization is available
// (background.md §3, issue #57).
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
