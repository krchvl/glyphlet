import { isContentScriptSender, isInternalExtensionSender } from '@/shared/transport';
import type { SenderPolicy, SenderPolicyMap } from '@/shared/transport';

export const allowAnySender: SenderPolicy = () => true;

// The map is an allowlist: a request type without an entry is denied for every
// sender. zstd.* has no entries because it never travels through this router.
// translation.start/cancel belong to content scripts: the sender owns the page
// DOM it wants translated. translation.restore runs Background→Content, so its
// initiator is an extension-internal context (background.md §3).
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
