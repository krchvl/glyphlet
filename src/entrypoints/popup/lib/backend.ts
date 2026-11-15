import { createRuntimeChannel, createTransport } from '@/shared/transport';
import type {
	CatalogPairStatusesResult,
	ModelCheckResult,
	ModelDownloadResult,
	ModelOperationStatusResult,
	ModelStatusChangedEvent,
	PageModelStatus,
	TranslationCancelResult,
	TranslationPageCancelResult,
	TranslationPagePreparePayload,
	TranslationPagePrepareResult,
	TranslationPageRestoreResult,
	TranslationPageStartPayload,
	TranslationPageStartResult,
	TranslationPageStateResult,
	TranslationResult,
	TranslationTextStartPayload,
	UiBannerShowResult,
} from '@/shared/messaging';

export type PopupBackend = {
	getLanguages: () => Promise<{
		languages: string[];
		pairs: { sourceLanguage: string; targetLanguage: string }[];
	}>;
	getPairStatuses: () => Promise<CatalogPairStatusesResult>;
	onModelStatusChanged: (listener: (event: ModelStatusChangedEvent) => void) => () => void;
	translateText: (
		payload: TranslationTextStartPayload,
		requestId: string,
	) => Promise<TranslationResult>;
	cancelText: (targetRequestId: string) => Promise<TranslationCancelResult>;
	checkModel: (modelId: string) => Promise<ModelCheckResult>;
	getOperationStatus: (operationId: string) => Promise<ModelOperationStatusResult>;
	startPage: (payload: TranslationPageStartPayload) => Promise<TranslationPageStartResult>;
	preparePage: (payload: TranslationPagePreparePayload) => Promise<TranslationPagePrepareResult>;
	getPageState: () => Promise<TranslationPageStateResult>;
	cancelPage: (expectedTabId?: number) => Promise<TranslationPageCancelResult>;
	restorePage: (expectedTabId?: number) => Promise<TranslationPageRestoreResult>;
	showBanner: () => Promise<UiBannerShowResult>;
	downloadModel: (modelId: string) => Promise<ModelDownloadResult>;
	onModelDownloadCompleted: (
		listener: (payload: { operationId: string; modelId: string }) => void,
	) => () => void;
	onModelDownloadFailed: (
		listener: (payload: { operationId: string; modelId: string }) => void,
	) => () => void;
	destroy: () => void;
};

export function createPopupBackend(): PopupBackend {
	const transport = createTransport(createRuntimeChannel());

	return {
		getLanguages: () => transport.send('catalog.languages', {}),
		getPairStatuses: () => transport.send('catalog.pairStatuses', {}),
		onModelStatusChanged: (listener) => transport.onEvent('model.status.changed', listener),

		translateText: (payload, requestId) =>
			transport.send('translation.text.start', payload, { requestId }),
		cancelText: (targetRequestId) => transport.send('translation.text.cancel', { targetRequestId }),
		checkModel: (modelId) => transport.send('model.check', { modelId }),
		getOperationStatus: (operationId) => transport.send('model.operation.status', { operationId }),
		startPage: (payload) => transport.send('translation.page.start', payload),
		preparePage: (payload) => transport.send('translation.page.prepare', payload),
		getPageState: () => transport.send('translation.page.state', {}),
		cancelPage: (expectedTabId) => transport.send('translation.page.cancel', { expectedTabId }),
		restorePage: (expectedTabId) => transport.send('translation.page.restore', { expectedTabId }),
		showBanner: () => transport.send('ui.banner.show', {}),
		downloadModel: (modelId) => transport.send('model.download', { modelId }),
		onModelDownloadCompleted: (listener) => transport.onEvent('model.download.completed', listener),
		onModelDownloadFailed: (listener) => transport.onEvent('model.download.failed', listener),
		destroy: () => transport.destroy(),
	};
}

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
