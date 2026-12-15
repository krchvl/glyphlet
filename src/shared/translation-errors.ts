import type { PageModelStatus } from './messaging';

// User-facing copy per protocol error: no internal codes, stack traces, model
// identifiers, or engine details (mockup-spec §3.4).
export function describeTranslationError(error: unknown): string {
	const code = readErrorCode(error);

	switch (code) {
		case 'UNSUPPORTED_LANGUAGE_PAIR':
		case 'UNSUPPORTED_ROUTE':
			return 'This language pair is not available.';
		case 'SOURCE_LANGUAGE_UNDETECTED':
			return 'Couldn’t detect the page language — choose the source language manually.';
		case 'STALE_DOCUMENT_SESSION':
			return 'This page has changed. Reload it and try again.';
		case 'RESOURCE_UNAVAILABLE':
			return 'This page can’t be translated.';
		case 'MODEL_NOT_FOUND':
			return 'The translation model needs to be downloaded.';
		default:
			return 'Translation failed. Try again.';
	}
}

function readErrorCode(error: unknown): string | null {
	if (typeof error === 'object' && error !== null && 'code' in error) {
		const value = (error as { code?: unknown }).code;

		return typeof value === 'string' ? value : null;
	}

	return null;
}

export function describeMissingModels(models: readonly PageModelStatus[]): string | null {
	if (models.length === 0) {
		return null;
	}

	return models.some((model) => model.status === 'downloading')
		? 'Downloading the translation model…'
		: 'The translation model needs to be downloaded.';
}
