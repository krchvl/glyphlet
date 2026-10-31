import type { RequestType } from '@/shared/messaging';

/**
 * Default send timeouts per request type, in milliseconds.
 *
 * Values follow docs/protocol.md §10. Assumptions not covered by the table:
 * `translation.restore` reuses the translation timeout, `engine.dispose` is set
 * to 10 seconds. `model.download` has no fixed timeout: only the acceptance
 * response is awaited and delivery failures reject the request anyway.
 */
export const DEFAULT_REQUEST_TIMEOUTS_MS: { [T in RequestType]: number | null } = {
	'translation.start': 30_000,
	'translation.cancel': 5_000,
	'translation.restore': 30_000,
	'model.check': 5_000,
	'model.download': null,
	'model.cancelDownload': 5_000,
	'model.delete': 10_000,
	'model.operation.status': 5_000,
	'engine.initialize': 60_000,
	'engine.dispose': 10_000,
	'engine.status': 5_000,
};
