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
		router.registerHandler('translation.text.start', (payload, context) =>
			service.start(
				{
					sourceLanguage: payload.sourceLanguage,
					targetLanguage: payload.targetLanguage,
					segmentId: context.requestId,
					format: 'text',
					generation: 0,
					text: payload.text,
				},
				{ requestId: context.requestId },
			),
		);
		router.registerHandler('translation.text.cancel', (payload) => service.cancel(payload));
	};
}
