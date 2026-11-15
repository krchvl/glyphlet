import { isContentScriptSender, isInternalExtensionSender } from '@/shared/transport';
import type { SenderPolicy, SenderPolicyMap } from '@/shared/transport';

export const allowAnySender: SenderPolicy = () => true;

export function createBackgroundSenderPolicy(): SenderPolicyMap {
	return {
		'engine.initialize': isInternalExtensionSender,
		'engine.dispose': isInternalExtensionSender,
		'engine.status': isInternalExtensionSender,

		'model.download': isInternalExtensionSender,
		'model.cancelDownload': isInternalExtensionSender,
		'model.delete': isInternalExtensionSender,

		'model.check': allowAnySender,
		'model.operation.status': allowAnySender,

		'translation.start': isContentScriptSender,
		'translation.cancel': isContentScriptSender,

		'translation.text.start': isInternalExtensionSender,
		'translation.text.cancel': isInternalExtensionSender,

		'translation.restore': isInternalExtensionSender,

		'catalog.languages': isInternalExtensionSender,
		'catalog.pairStatuses': isInternalExtensionSender,
		'translation.page.start': isInternalExtensionSender,
		'translation.page.prepare': isInternalExtensionSender,
		'translation.page.state': isInternalExtensionSender,
		'translation.page.cancel': isInternalExtensionSender,
		'translation.page.restore': isInternalExtensionSender,

		'ui.banner.show': isInternalExtensionSender,
	};
}
