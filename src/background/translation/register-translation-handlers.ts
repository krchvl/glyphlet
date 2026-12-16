import type { TranslationAdmission } from './translation-admission';
import type { TranslationStartPayload } from '@/shared/messaging';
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

	return `tab:${sender.tabId ?? '?'}:frame:${sender.frameId ?? 0}${sender.documentId ? `:document:${sender.documentId}` : ''}`;
}

export function createTranslationHandlerRegistration(
	service: TranslationService,
	options?: {
		admission: TranslationAdmission;
		authorize: (payload: TranslationStartPayload, context: RequestContext) => Promise<void>;
	},
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('translation.start', async (payload, context) => {
			if (options) {
				await options.authorize(payload, context);
				return options.admission.start(
					payload,
					context.requestId,
					`${ownerKeyOf(context)}:session:${payload.sessionId}`,
					() => options.authorize(payload, context),
				);
			}
			return service.start(payload, {
				requestId: context.requestId,
				ownerKey: ownerKeyOf(context),
			});
		});
		router.registerHandler('translation.cancel', async (payload, context) => {
			if (options) {
				return {
					cancelled: await options.admission.cancelOwned(
						payload.targetRequestId,
						`${ownerKeyOf(context)}:session:${payload.sessionId}`,
					),
				};
			}
			return service.cancel(payload, { ownerKey: ownerKeyOf(context) });
		});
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
