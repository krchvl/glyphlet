import type { PageControlPayload, PageControlStateResult } from '@/shared/messaging';
import { createRuntimeChannel, createTransport } from '@/shared/transport';
import type {
	CatalogPairStatusesResult,
	DictionaryRuleDeleteResult,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
	DictionaryStateResult,
	KeepDictionaryCreateResult,
	KeepDictionaryDeleteResult,
	KeepDictionaryListResult,
	KeepDictionaryToggleResult,
	KeepWordAddResult,
	KeepWordUpdateResult,
	KeepWordDeleteResult,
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

const POPUP_CONSUMER_ID = 'popup';

export type PopupBackend = {
	getPageControl: () => Promise<PageControlStateResult>;
	controlPage: (payload: PageControlPayload) => Promise<PageControlStateResult>;
	getLanguages: () => Promise<{
		languages: string[];
		pairs: { sourceLanguage: string; targetLanguage: string }[];
	}>;
	getPairStatuses: () => Promise<CatalogPairStatusesResult>;
	// Which terminology rules the background translates against; the popup re-reads it before it
	// reuses a displayed output, so an edited rule cannot keep an old answer on screen.
	getDictionaryState: () => Promise<DictionaryStateResult>;
	// The shipped dictionaries of one pair, their shipped words and the stored pair rules. Each
	// answer carries the version the background now translates against.
	getDictionaryRules: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<DictionaryRuleListResult>;
	saveDictionaryRule: (rule: DictionaryRuleSavePayload) => Promise<DictionaryRuleSaveResult>;
	deleteDictionaryRule: (
		sourceLanguage: string,
		targetLanguage: string,
		id: string,
	) => Promise<DictionaryRuleDeleteResult>;
	// The one change a shipped dictionary accepts as a whole: on or off. Its answer carries the
	// sets of that pair and the revision the background now translates against.
	toggleDictionarySet: (setId: string, enabled: boolean) => Promise<DictionarySetToggleResult>;
	getKeepDictionaries: () => Promise<KeepDictionaryListResult>;
	createKeepDictionary: (name: string) => Promise<KeepDictionaryCreateResult>;
	deleteKeepDictionary: (id: string) => Promise<KeepDictionaryDeleteResult>;
	toggleKeepDictionary: (id: string, enabled: boolean) => Promise<KeepDictionaryToggleResult>;
	addKeepWord: (dictionaryId: string, word: string) => Promise<KeepWordAddResult>;
	updateKeepWord: (dictionaryId: string, id: string, word: string) => Promise<KeepWordUpdateResult>;
	deleteKeepWord: (dictionaryId: string, id: string) => Promise<KeepWordDeleteResult>;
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
	deletePair: (
		sourceLanguage: string,
		targetLanguage: string,
		force?: boolean,
	) => Promise<ModelDeletePairResult>;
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
		getPageControl: () => transport.send('translation.page.controlState', {}),
		controlPage: (payload) => transport.send('translation.page.control', payload),
		getLanguages: () => transport.send('catalog.languages', {}),
		getPairStatuses: () => transport.send('catalog.pairStatuses', {}),
		getDictionaryState: () => transport.send('dictionary.state', {}),
		getDictionaryRules: (sourceLanguage, targetLanguage) =>
			transport.send('dictionary.rule.list', { sourceLanguage, targetLanguage }),
		saveDictionaryRule: (rule) => transport.send('dictionary.rule.save', rule),
		deleteDictionaryRule: (sourceLanguage, targetLanguage, id) =>
			transport.send('dictionary.rule.delete', { sourceLanguage, targetLanguage, id }),
		toggleDictionarySet: (setId, enabled) =>
			transport.send('dictionary.set.toggle', { setId, enabled }),
		getKeepDictionaries: () => transport.send('dictionary.keep.list', {}),
		createKeepDictionary: (name) => transport.send('dictionary.keep.create', { name }),
		deleteKeepDictionary: (id) => transport.send('dictionary.keep.delete', { id }),
		toggleKeepDictionary: (id, enabled) =>
			transport.send('dictionary.keep.toggle', { id, enabled }),
		addKeepWord: (dictionaryId, word) =>
			transport.send('dictionary.keep.word.add', { dictionaryId, word }),
		updateKeepWord: (dictionaryId, id, word) =>
			transport.send('dictionary.keep.word.update', { dictionaryId, id, word }),
		deleteKeepWord: (dictionaryId, id) =>
			transport.send('dictionary.keep.word.delete', { dictionaryId, id }),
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
		downloadModel: (modelId) =>
			transport.send('model.download', { modelId, consumerId: POPUP_CONSUMER_ID }),
		deletePair: (sourceLanguage, targetLanguage, force) =>
			transport.send('model.deletePair', { sourceLanguage, targetLanguage, force }),
		cancelPairDownload: (sourceLanguage, targetLanguage) =>
			transport.send('model.cancelPairDownload', {
				sourceLanguage,
				targetLanguage,
				consumerId: POPUP_CONSUMER_ID,
			}),
		onModelDownloadCompleted: (listener) => transport.onEvent('model.download.completed', listener),
		onModelDownloadFailed: (listener) => transport.onEvent('model.download.failed', listener),
		destroy: () => transport.destroy(),
	};
}

export { describeMissingModels, describeTranslationError } from '@/shared/translation-errors';
