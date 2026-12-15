import type { MessageRouter } from '@/background/message-router';
import type { RequestContext } from '@/shared/transport';
import { isContentScriptSender } from '@/shared/transport';
import type { TranslationService } from './translation-service';

// Content callers are bound to their tab/frame so one allowed page cannot
// cancel another page's translation by guessing its request id; internal
// (extension page) callers keep the omni-cancel behaviour.
function ownerKeyOf(context: RequestContext): string | null {
	const sender = context.sender;

	if (!sender || !isContentScriptSender(sender)) {
		return null;
	}

	return `tab:${sender.tabId ?? '?'}:frame:${sender.frameId ?? 0}`;
}

export function createTranslationHandlerRegistration(
	service: TranslationService,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('translation.start', (payload, context) =>
			service.start(payload, { requestId: context.requestId, ownerKey: ownerKeyOf(context) }),
		);
		router.registerHandler('translation.cancel', (payload, context) =>
			service.cancel(payload, { ownerKey: ownerKeyOf(context) }),
		);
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
				{ requestId: context.requestId, ownerKey: ownerKeyOf(context) },
			),
		);
		router.registerHandler('translation.text.cancel', (payload, context) =>
			service.cancel(payload, { ownerKey: ownerKeyOf(context) }),
		);
	};
}
