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

		'translation.restore': isInternalExtensionSender,
	};
}
