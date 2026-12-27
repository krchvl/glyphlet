import type { ProtocolMessageKey } from './i18n/protocol-messages';
import type { LocalizedMessage } from './i18n/protocol-messages';

// Maps a protocol error to the message that describes it for the user: no
// internal codes, stack traces, model identifiers, or engine details
// (mockup-spec §3.4). The wording lives in the catalogs, so a content script
// never has to pick a language.
export function translationErrorKey(error: unknown): ProtocolMessageKey {
	switch (readErrorCode(error)) {
		case 'UNSUPPORTED_LANGUAGE_PAIR':
		case 'UNSUPPORTED_ROUTE':
			return 'error.unsupportedPair';
		case 'SOURCE_LANGUAGE_UNDETECTED':
			return 'error.sourceUndetected';
		case 'STALE_DOCUMENT_SESSION':
			return 'error.stalePage';
		case 'RESOURCE_UNAVAILABLE':
			return 'error.resourceUnavailable';
		case 'MODEL_NOT_FOUND':
			return 'error.modelMissing';
		default:
			return 'error.generic';
	}
}

export function translationErrorMessage(error: unknown): LocalizedMessage {
	return { key: translationErrorKey(error) };
}

function readErrorCode(error: unknown): string | null {
	if (typeof error === 'object' && error !== null && 'code' in error) {
		const value = (error as { code?: unknown }).code;

		return typeof value === 'string' ? value : null;
	}

	return null;
}
