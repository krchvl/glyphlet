import type { MessageRouter } from '@/background/message-router';
import type { TranslationService } from './translation-service';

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
