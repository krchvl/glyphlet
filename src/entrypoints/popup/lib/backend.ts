import type { PageControlPayload, PageControlStateResult } from '@/shared/messaging';
import { createRuntimeChannel, createTransport } from '@/shared/transport';
import type {
	CatalogModelInfoResult,
	CatalogPairStatusesResult,
	DictionaryRuleDeleteResult,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
	DictionaryStateResult,
	UserDictionaryCreateResult,
	UserDictionaryDeleteResult,
	UserDictionaryListResult,
	UserDictionaryToggleResult,
	UserDictionaryWordAddResult,
	UserDictionaryWordUpdateResult,
	UserDictionaryWordDeleteResult,
	ModelCancelPairDownloadResult,
	ModelCheckResult,
	ModelDeletePairResult,
	ModelDownloadResult,
	ModelOperationStatusResult,
	ElementRuleListResult,
	ElementRuleRemoveResult,
	ElementRuleSaveResult,
	ElementRuleSitesResult,
	ElementRuleToggleResult,
	ModelStatusChangedEvent,
	UiElementPickerStartResult,
	UiElementRulePreviewResult,
	TranslationCancelResult,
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
	getUserDictionaries: () => Promise<UserDictionaryListResult>;
	createUserDictionary: (
		name: string,
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<UserDictionaryCreateResult>;
	deleteUserDictionary: (id: string) => Promise<UserDictionaryDeleteResult>;
	toggleUserDictionary: (id: string, enabled: boolean) => Promise<UserDictionaryToggleResult>;
	addUserDictionaryWord: (
		dictionaryId: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryWordAddResult>;
	updateUserDictionaryWord: (
		dictionaryId: string,
		id: string,
		source: string,
		target: string,
	) => Promise<UserDictionaryWordUpdateResult>;
	deleteUserDictionaryWord: (
		dictionaryId: string,
		id: string,
	) => Promise<UserDictionaryWordDeleteResult>;
	getElementRules: (origin: string) => Promise<ElementRuleListResult>;
	getElementRuleSites: () => Promise<ElementRuleSitesResult>;
	saveElementRule: (
		origin: string,
		selector: string,
		label: string,
	) => Promise<ElementRuleSaveResult>;
	toggleElementRule: (
		origin: string,
		id: string,
		enabled: boolean,
	) => Promise<ElementRuleToggleResult>;
	removeElementRule: (origin: string, id: string) => Promise<ElementRuleRemoveResult>;
	startElementPicker: (
		expectedTabId: number,
		sessionId: string,
	) => Promise<UiElementPickerStartResult>;
	previewElementRule: (
		expectedTabId: number,
		sessionId: string,
		selector: string,
	) => Promise<UiElementRulePreviewResult>;
	onModelStatusChanged: (listener: (event: ModelStatusChangedEvent) => void) => () => void;
	translateText: (
		payload: TranslationTextStartPayload,
		requestId: string,
	) => Promise<TranslationResult>;
	cancelText: (targetRequestId: string) => Promise<TranslationCancelResult>;
	checkModel: (modelId: string) => Promise<ModelCheckResult>;
	getModelInfo: (modelId: string) => Promise<CatalogModelInfoResult>;
	getOperationStatus: (operationId: string) => Promise<ModelOperationStatusResult>;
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
		getUserDictionaries: () => transport.send('dictionary.user.list', {}),
		createUserDictionary: (name, sourceLanguage, targetLanguage) =>
			transport.send('dictionary.user.create', { name, sourceLanguage, targetLanguage }),
		deleteUserDictionary: (id) => transport.send('dictionary.user.delete', { id }),
		toggleUserDictionary: (id, enabled) =>
			transport.send('dictionary.user.toggle', { id, enabled }),
		addUserDictionaryWord: (dictionaryId, source, target) =>
			transport.send('dictionary.user.word.add', { dictionaryId, source, target }),
		updateUserDictionaryWord: (dictionaryId, id, source, target) =>
			transport.send('dictionary.user.word.update', { dictionaryId, id, source, target }),
		deleteUserDictionaryWord: (dictionaryId, id) =>
			transport.send('dictionary.user.word.delete', { dictionaryId, id }),
		getElementRules: (origin) => transport.send('elementRule.list', { origin }),
		getElementRuleSites: () => transport.send('elementRule.sites', {}),
		saveElementRule: (origin, selector, label) =>
			transport.send('elementRule.save', { origin, selector, label }),
		toggleElementRule: (origin, id, enabled) =>
			transport.send('elementRule.toggle', { origin, id, enabled }),
		removeElementRule: (origin, id) => transport.send('elementRule.remove', { origin, id }),
		startElementPicker: (expectedTabId, sessionId) =>
			transport.send('ui.elementPicker.start', { expectedTabId, sessionId }),
		previewElementRule: (expectedTabId, sessionId, selector) =>
			transport.send('ui.elementRule.preview', { expectedTabId, sessionId, selector }),
		onModelStatusChanged: (listener) => transport.onEvent('model.status.changed', listener),

		translateText: (payload, requestId) =>
			transport.send('translation.text.start', payload, { requestId }),
		cancelText: (targetRequestId) => transport.send('translation.text.cancel', { targetRequestId }),
		checkModel: (modelId) => transport.send('model.check', { modelId }),
		getModelInfo: (modelId) => transport.send('catalog.modelInfo', { modelId }),
		getOperationStatus: (operationId) => transport.send('model.operation.status', { operationId }),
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

export { describeTranslationError } from '@/shared/translation-errors';
