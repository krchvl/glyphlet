import { createRuntimeChannel, createTransport } from '@/shared/transport';
import type {
	CatalogPairStatusesResult,
	ModelCancelPairDownloadResult,
	ModelCheckResult,
	ModelDeletePairResult,
	ModelDownloadResult,
	ModelOperationStatusResult,
	ModelStatusChangedEvent,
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
	downloadModel: (modelId: string) => Promise<ModelDownloadResult>;
	deletePair: (sourceLanguage: string, targetLanguage: string) => Promise<ModelDeletePairResult>;
	cancelPairDownload: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<ModelCancelPairDownloadResult>;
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
		downloadModel: (modelId) => transport.send('model.download', { modelId }),
		deletePair: (sourceLanguage, targetLanguage) =>
			transport.send('model.deletePair', { sourceLanguage, targetLanguage }),
		cancelPairDownload: (sourceLanguage, targetLanguage) =>
			transport.send('model.cancelPairDownload', { sourceLanguage, targetLanguage }),
		onModelDownloadCompleted: (listener) => transport.onEvent('model.download.completed', listener),
		onModelDownloadFailed: (listener) => transport.onEvent('model.download.failed', listener),
		destroy: () => transport.destroy(),
	};
}

export { describeMissingModels, describeTranslationError } from '@/shared/translation-errors';
