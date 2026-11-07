import { isInternalExtensionSender } from '@/shared/transport';
import type { SenderPolicy, SenderPolicyMap } from '@/shared/transport';

export const allowAnySender: SenderPolicy = () => true;

// The map is an allowlist: a request type without an entry is denied for every
// sender. translation.* has no entries because its registration is not wired
// behind the router yet (background.md §3), and zstd.* never travels through it.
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
	};
}
