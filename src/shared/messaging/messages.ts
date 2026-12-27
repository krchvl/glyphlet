import type { ProtocolError } from './protocol';
import type { LocalizedMessage } from '@/shared/i18n/protocol-messages';

import type {
	TranslationCancelReason,
	WorkerCancelPayload,
	WorkerCancelResult,
	WorkerModelLoadResult,
	WorkerModelUnloadPayload,
	WorkerModelUnloadResult,
	WorkerTranslatePayload,
	WorkerTranslateResult,
} from '@/shared/engine-contracts';

export { TRANSLATION_CANCEL_REASONS } from '@/shared/engine-contracts';
export type { TranslationCancelReason };

export const MODEL_STATUSES = ['not_installed', 'downloading', 'installed', 'corrupted'] as const;

export type ModelStatus = (typeof MODEL_STATUSES)[number];

export const OPERATION_STATUSES = [
	'accepted',
	'downloading',
	'verifying',
	'installing',
	'completed',
	'failed',
	'cancelled',
	'interrupted',
] as const;

export type OperationStatus = (typeof OPERATION_STATUSES)[number];

export const ENGINE_STATUSES = [
	'uninitialized',
	'initializing',
	'ready',
	'disposing',
	'error',
] as const;

export type EngineStatus = (typeof ENGINE_STATUSES)[number];

export const ENGINE_DISPOSE_REASONS = ['idle', 'shutdown', 'reconfiguration'] as const;

export type EngineDisposeReason = (typeof ENGINE_DISPOSE_REASONS)[number];

export type TranslationRoute = {
	languages: string[];
	modelIds: string[];
};

export const TRANSLATION_INPUT_FORMATS = ['text', 'html'] as const;

export type TranslationInputFormat = (typeof TRANSLATION_INPUT_FORMATS)[number];

export const TEXT_TRANSLATION_MAX_LENGTH = 5000;

export type TranslationTextStartPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	text: string;
};

export type TranslationStartPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	segmentId: string;
	format: TranslationInputFormat;
	generation: number;
	text: string;
	sessionId?: string;
	translationGeneration?: number;
};

export const OVERLAY_SOURCES = ['rule', 'engine', 'engine+overlay'] as const;

export type OverlaySource = (typeof OVERLAY_SOURCES)[number];

// The version a cache keys on when no overlay rule is active. EMPTY_SNAPSHOT carries the same value,
// so a result without an echoed fingerprint and the reported state of an empty dictionary agree.
export const NO_DICTIONARY_RULES_FINGERPRINT = 'none';

export type TranslationResult = {
	translatedText: string;
	sourceLanguage: string;
	targetLanguage: string;
	route: TranslationRoute;
	// Echoed only when an overlay was active for the request, so a cached output can be
	// invalidated when the rules that produced it change. Its absence means
	// NO_DICTIONARY_RULES_FINGERPRINT.
	dictionaryFingerprint?: string;
	overlayAppliedCount?: number;
	overlaySource?: OverlaySource;
};

export type TranslationCancelPayload = {
	sessionId?: string;
	targetRequestId: string;
	reason?: TranslationCancelReason;
};

export type TranslationCancelResult = {
	cancelled: boolean;
};

export type TranslationRestorePayload = {
	tabId: number;
	frameId?: number;
	sessionId?: string;
	translationGeneration?: number;
};

export type TranslationRestoreResult = {
	restored: boolean;
};

export const PAGE_TRANSLATION_STATES = [
	'idle',
	'detecting',
	'translating',
	'translated',
	'partially_translated',
	'restoring',
	'error',
] as const;

export type PageTranslationState = (typeof PAGE_TRANSLATION_STATES)[number];

export type PageStateCounts = {
	applied: number;
	failed: number;
	skipped: number;
	deferred: number;
};

export type PageTranslationError = {
	code: string;
	details?: unknown;
};

export type PageStateProgress = {
	completed: number;
	total: number;
	percentage: number;
};

export type PageStateSnapshot = {
	state: PageTranslationState;
	sourceLanguage: string | null;
	targetLanguage: string | null;
	counts: PageStateCounts;
	progress?: PageStateProgress;
	hasAppliedContent: boolean;
	hasRestorationConflicts: boolean;
	error: PageTranslationError | null;
};

export type CatalogLanguagesPayload = Record<string, never>;

export type CatalogLanguagesResult = {
	languages: string[];
	pairs: { sourceLanguage: string; targetLanguage: string }[];
};

export type CatalogPairStatusesPayload = Record<string, never>;

export const CATALOG_PAIR_STATUSES = [
	'loaded',
	'installed',
	'not_installed',
	'downloading',
] as const;

export type CatalogPairStatusState = (typeof CATALOG_PAIR_STATUSES)[number];

export type CatalogPairStatus = {
	sourceLanguage: string;
	targetLanguage: string;
	ready: boolean;
	status: CatalogPairStatusState;
	viaLanguage?: string;
	modelIds: string[];
	installedAt?: number;
	installedBytes?: number;
	downloadBytes?: number;
};

export type CatalogPairStatusesResult = {
	statuses: CatalogPairStatus[];
};

export type CatalogModelInfoPayload = {
	modelId: string;
};

export type CatalogModelInfoFileSource = {
	provider: string;
	url: string;
	sizeBytes: number;
	sha256: string;
	encoding: string;
};

export type CatalogModelInfoFile = {
	id: string;
	role: string;
	sizeBytes: number;
	sha256: string;
	sources: CatalogModelInfoFileSource[];
	provenance: { recordId: string; lastModified: number };
};

export type CatalogModelInfoResult = {
	id: string;
	revision: string;
	name: string;
	sourceLanguage: string;
	targetLanguage: string;
	architecture: string;
	upstreamVersion: string;
	runtimeCompatibility: { modelFormatVersion: string; gemmPrecision: string };
	files: CatalogModelInfoFile[];
	license: { spdxId: string; url: string };
};

export type DictionaryStatePayload = Record<string, never>;

// What the overlay layer can do, stated as facts rather than as limitations the interface has to
// interpret: canMapPartial false means a term is only replaced when it fills a whole sentence.
export type DictionaryStateResult = {
	fingerprint: string;
	builtinDigest: string;
	revision: number;
	ruleCount: number;
	pairCount: number;
	mapperId: string;
	canMapPartial: boolean;
};

// A shipped dictionary as the unit the user switches as a whole. Its shipped words are read-only
// and travel separately as DictionaryBuiltinWord rows.
export type DictionaryBuiltinSetEntry = {
	id: string;
	name: string;
	version: string;
	sourceLanguage: string;
	targetLanguage: string;
	entryCount: number;
	enabled: boolean;
};

// A phrase the user saved, as the editing surface sees it. The identity the store keys a row by
// stays in the runtime, so the interface only ever handles the text the user reads and types.
export type DictionaryRuleEntry = {
	id: string;
	sourceLanguage: string;
	targetLanguage: string;
	source: string;
	target: string;
	enabled: boolean;
	// A row saved to remove a shipped phrase: it is not applied and is listed on the shipped word
	// it removes, so deleting it restores that phrase.
	suppressed: boolean;
	// The user dictionary the row belongs to; null marks a free-standing override or custom word.
	dictionaryId: string | null;
	// Whether it stands in for a shipped phrase of an active set, which is what makes deleting it
	// restore that phrase rather than remove the term.
	overridesBuiltin: boolean;
};

// A shipped word as the editing surface lists it. The shipped wording is read-only; a saved user
// rule with the same normalized source replaces it while it exists.
export type DictionaryBuiltinWord = {
	setId: string;
	source: string;
	target: string;
	overriddenBy: DictionaryRuleEntry | null;
};

export const DICTIONARY_RULE_TEXT_MAX_LENGTH = 500;

// A set id is a manifest identifier, not user text; the cap only stops an oversized payload from
// reaching a lookup that can never match one.
export const DICTIONARY_SET_ID_MAX_LENGTH = 120;
export const DICTIONARY_NAME_MAX_LENGTH = 120;

export type DictionaryRuleListPayload = {
	sourceLanguage: string;
	targetLanguage: string;
};

export type DictionaryRuleListResult = {
	// Only the sets of the requested direction, since a set is pair-scoped.
	sets: DictionaryBuiltinSetEntry[];
	// The shipped words of those sets, in manifest order, with the user rule overriding each one.
	words: DictionaryBuiltinWord[];
	rules: DictionaryRuleEntry[];
	// Why a shipped set or a stored row could not be used, already phrased for the interface.
	diagnostics: string[];
	state: DictionaryStateResult;
};

export type DictionarySetTogglePayload = {
	setId: string;
	enabled: boolean;
};

export type DictionarySetToggleResult = {
	sets: DictionaryBuiltinSetEntry[];
	state: DictionaryStateResult;
};

export type DictionaryRuleSavePayload = {
	// Absent adds a term; the id of a listed user rule edits that row.
	id?: string;
	sourceLanguage: string;
	targetLanguage: string;
	source: string;
	target: string;
	enabled?: boolean;
	// Saves a row that removes a shipped phrase instead of replacing its wording.
	suppressed?: boolean;
};

export type DictionaryRuleSaveResult = {
	rule: DictionaryRuleEntry;
	state: DictionaryStateResult;
};

export type DictionaryRuleDeletePayload = {
	sourceLanguage: string;
	targetLanguage: string;
	id: string;
};

export type DictionaryRuleDeleteResult = {
	deleted: boolean;
	state: DictionaryStateResult;
};

export type UserDictionaryWordEntry = {
	id: string;
	source: string;
	target: string;
	enabled: boolean;
};

// A dictionary the user created for one language pair. Its rows are ordinary pair rules, so a
// translation behaves the same whether the wording came from here or from a free-standing rule.
export type UserDictionaryEntry = {
	id: string;
	name: string;
	enabled: boolean;
	sourceLanguage: string;
	targetLanguage: string;
	words: UserDictionaryWordEntry[];
};

export type UserDictionaryListPayload = Record<string, never>;

export type UserDictionaryListResult = {
	dictionaries: UserDictionaryEntry[];
	state: DictionaryStateResult;
};

export type UserDictionaryCreatePayload = {
	name: string;
	sourceLanguage: string;
	targetLanguage: string;
};
export type UserDictionaryCreateResult = {
	dictionary: UserDictionaryEntry;
	state: DictionaryStateResult;
};
export type UserDictionaryDeletePayload = { id: string };
export type UserDictionaryDeleteResult = { deleted: boolean; state: DictionaryStateResult };
export type UserDictionaryTogglePayload = { id: string; enabled: boolean };
export type UserDictionaryToggleResult = {
	dictionary: UserDictionaryEntry;
	state: DictionaryStateResult;
};
export type UserDictionaryWordAddPayload = {
	dictionaryId: string;
	source: string;
	target: string;
};
export type UserDictionaryWordAddResult = {
	dictionary: UserDictionaryEntry;
	state: DictionaryStateResult;
};
export type UserDictionaryWordUpdatePayload = {
	dictionaryId: string;
	id: string;
	source: string;
	target: string;
};
export type UserDictionaryWordUpdateResult = {
	dictionary: UserDictionaryEntry;
	state: DictionaryStateResult;
};
export type UserDictionaryWordDeletePayload = { dictionaryId: string; id: string };
export type UserDictionaryWordDeleteResult = {
	dictionary: UserDictionaryEntry;
	state: DictionaryStateResult;
};

export type TranslationPageStartPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	expectedTabId?: number;
	sessionId?: string;
};

export type PageModelStatus = {
	modelId: string;
	status: ModelStatus;
	operationId?: string;
};

export type TranslationPageStartResult = {
	started: boolean;
	state?: PageStateSnapshot;
	missingModels?: PageModelStatus[];
	reason?: 'tab-changed';
	tabId: number | null;
};

export type TranslationPagePreparePayload = {
	sourceLanguage: string;
	targetLanguage: string;
	expectedTabId?: number;
	sessionId?: string;
};

export type TranslationPagePrepareResult = {
	sourceLanguage: string;
	missingModels?: PageModelStatus[];
	tabId: number | null;
};

export type TranslationPageCancelDownloadPayload = {
	sessionId?: string;
	sourceLanguage: string;
	targetLanguage: string;
};

export type TranslationPageCancelDownloadResult = {
	cancelled: boolean;
};

export type TranslationPageStatePayload = {
	sessionId?: string;
};

export type TranslationPageStateResult = {
	state: PageStateSnapshot | null;
	tabId: number | null;
};

export type TranslationPageCancelPayload = {
	expectedTabId?: number;
	sessionId?: string;
};

export type TranslationPageCancelResult = {
	stopped: boolean;
	reason?: 'tab-changed';
	tabId: number | null;
};

export type TranslationPageRestorePayload = {
	expectedTabId?: number;
	sessionId?: string;
};

export type TranslationPageRestoreResult = {
	restored: boolean;
	reason?: 'tab-changed';
	tabId: number | null;
};

export type TranslationPageDownloadPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	sessionId?: string;
};

export type TranslationPageDownloadModel = {
	modelId: string;
	operationId: string;
};

export type TranslationPageDownloadResult = {
	models: TranslationPageDownloadModel[];
	tabId: number | null;
};

export type TranslationPageDownloadStatusPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	operationIds: string[];
	sessionId?: string;
};

export type TranslationPageDownloadOperation = {
	modelId: string;
	operationId: string;
	status: OperationStatus;
	error?: ProtocolError;
};

export type TranslationPageDownloadStatusResult = {
	operations: TranslationPageDownloadOperation[];
	tabId: number | null;
};

export type TranslationPageHelloPayload = {
	sessionId: string;
};

export type TranslationPageHelloResult = {
	registered: boolean;
};

export const PAGE_CONTROL_PHASES = [
	'ready',
	'preparing',
	'downloading',
	'translating',
	'translated',
	'partial',
	'restoring',
	'error',
] as const;
export type PageControlPhase = (typeof PAGE_CONTROL_PHASES)[number];
export type PageControlState = {
	sessionId: string;
	origin: string;
	declaredLanguage: string | null;
	sourceLanguage: string;
	targetLanguage: string;
	phase: PageControlPhase;
	message: LocalizedMessage | null;
	snapshot: PageStateSnapshot;
	autoEligible: boolean;
	autoTranslate: boolean;
	revoked: boolean;
};
export type PageControlCommand =
	| { action: 'translate'; sourceLanguage: string; targetLanguage: string }
	| { action: 'setAutoTranslate'; enabled: boolean; sourceLanguage: string; targetLanguage: string }
	| { action: 'cancel' | 'restore' };
export type PageControlPayload = PageControlCommand & { expectedTabId: number; sessionId: string };
export type PageRuntimeControlPayload = PageControlCommand & { tabId: number; sessionId: string };
export type PageControlStateResult = { tabId: number | null; control: PageControlState | null };
export type PageRuntimeControlStatePayload = { tabId: number; sessionId: string };
export type PageRuntimeControlStateResult = { control: PageControlState };

export type ElementRuleEntry = {
	id: string;
	selector: string;
	label: string;
	enabled: boolean;
	createdAt: number;
};

export type ElementRuleListPayload = {
	origin: string;
};

export type ElementRuleListResult = {
	origin: string;
	rules: ElementRuleEntry[];
};

export type ElementRuleSavePayload = {
	origin: string;
	selector: string;
	label: string;
};

export type ElementRuleSaveResult = {
	origin: string;
	rule: ElementRuleEntry;
	rules: ElementRuleEntry[];
};

export type ElementRuleTogglePayload = {
	origin: string;
	id: string;
	enabled: boolean;
};

export type ElementRuleToggleResult = {
	origin: string;
	rules: ElementRuleEntry[];
};

export type ElementRuleRemovePayload = {
	origin: string;
	id: string;
};

export type ElementRuleRemoveResult = {
	origin: string;
	rules: ElementRuleEntry[];
};

// One site that still holds exclusion rules, listed by the settings screen. The
// two counts differ when a rule is switched off, so the list can show what is
// actually in effect next to how many rules the site holds.
export type ElementRuleSiteEntry = {
	origin: string;
	enabled: number;
	total: number;
};

export type ElementRuleSitesResult = {
	sites: ElementRuleSiteEntry[];
};

// The picker is started by the popup for one document session and reports its
// verdict back through the content runtime of that session.
export type UiElementPickerStartPayload = {
	expectedTabId: number;
	sessionId: string;
};

export type UiElementPickerStartResult = {
	started: boolean;
};

export type UiElementPickerStopPayload = {
	expectedTabId: number;
	sessionId: string;
};

export type UiElementPickerStopResult = {
	stopped: boolean;
};

// Background → content: activate or cancel the picker in the addressed document.
export type ElementPickerRunPayload = {
	tabId: number;
	sessionId: string;
	action: 'start' | 'stop';
};

export type ElementPickerRunResult = {
	active: boolean;
};

// Popup → background: outline the elements a stored rule matches while the user
// points at the rule. An empty selector clears the outline.
export type UiElementRulePreviewPayload = {
	expectedTabId: number;
	sessionId: string;
	selector: string;
};

export type UiElementRulePreviewResult = {
	previewing: boolean;
};

// Background → content: the same request addressed at the document session that
// applies the rule.
export type ElementRulePreviewPayload = {
	tabId: number;
	sessionId: string;
	selector: string;
};

export type ElementRulePreviewResult = {
	previewing: boolean;
};

// Content → background: the user confirmed an element and its selector. The
// tab and origin come from the sender, never from this payload.
export type ElementPickerCapturePayload = {
	sessionId: string;
	selector: string;
	label: string;
	matches: number;
};

export type ElementPickerCaptureResult = {
	origin: string;
	rule: ElementRuleEntry;
	rules: ElementRuleEntry[];
};

export type UiPageSyncPayload = Record<string, never>;

export type UiPageSyncResult = {
	synced: number;
};

export type UiPageTeardownRestoration = 'restored' | 'partial' | 'failed';

export type UiPageTeardownPayload = {
	sessionId?: string;
	translationGeneration?: number;
	tabId: number;
	frameId?: number;
};

export type UiPageTeardownResult = {
	disposed: boolean;
	restoration: UiPageTeardownRestoration;
};

export type TranslationResolveSourcePayload = {
	tabId: number;
	frameId?: number;
};

export type TranslationResolveSourceResult = {
	sourceLanguage: string | null;
};

export type TranslationStartPagePayload = {
	tabId: number;
	frameId?: number;
	sourceLanguage: string;
	targetLanguage: string;
	sessionId?: string;
	// The dictionary version the started run must key its cached outputs by. It travels with the start
	// because a page can be re-translated against edited rules long after the first run of its cache.
	dictionaryFingerprint?: string;
	translationGeneration?: number;
};

export type TranslationStartPageResult = {
	state: PageStateSnapshot;
};

export type TranslationStateQueryPayload = {
	tabId: number;
	frameId?: number;
	sessionId?: string;
};

export type TranslationStateQueryResult = {
	state: PageStateSnapshot;
	sessionId?: string;
	translationGeneration?: number;
};

export type TranslationStopPagePayload = {
	tabId: number;
	frameId?: number;
	sessionId?: string;
	translationGeneration?: number;
};

export type TranslationStopPageResult = {
	stopped: boolean;
};

export type ModelCheckPayload = {
	modelId: string;
};

export type ModelCheckResult = {
	modelId: string;
	available: boolean;
	status: ModelStatus;
	operationId?: string;
	installedAt?: number;
	installedBytes?: number;
	downloadBytes?: number;
};

export type ModelDownloadPayload = {
	modelId: string;
	consumerId?: string;
};

export type ModelDownloadResult = {
	operationId: string;
	status: 'accepted';
};

export type ModelCancelDownloadPayload = {
	operationId: string;
};

export type ModelCancelDownloadResult = {
	cancelled: boolean;
};

export type ModelDeletePayload = {
	modelId: string;
};

export type ModelDeleteResult = {
	modelId: string;
	deleted: boolean;
};

export type ModelOperationStatusPayload = {
	operationId: string;
};

export type ModelDeletePairPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	force?: boolean;
};

export type ModelAffectedPair = {
	sourceLanguage: string;
	targetLanguage: string;
	modelIds: string[];
};

export type ModelDeletePairResult = {
	deletedModelIds: string[];
	keptModelIds: string[];
	failedModelIds: string[];
	affectedPairs: ModelAffectedPair[];
};

export type ModelCancelPairDownloadPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	consumerId?: string;
};

export type ModelCancelPairDownloadResult = {
	cancelledModelIds: string[];
};

export type ModelOperationStatusResult = {
	operationId: string;
	modelId: string;
	status: OperationStatus;
	downloadedBytes: number;
	totalBytes?: number;
	error?: ProtocolError;
};

export type ZstdPushPayload = {
	decoderId: string;
	chunk: string;
	last: boolean;
	// Cumulative decoded-output budget enforced by the receiver (decompression
	// bomb guard). Constant for the lifetime of one decoder.
	maxDecodedBytes: number;
};

export type ZstdPushResult = {
	chunks: string[];
};

export type ZstdClosePayload = {
	decoderId: string;
};

export type ZstdCloseResult = {
	closed: boolean;
};

export type EngineInitializePayload = Record<string, never>;

export type EngineInitializeResult = {
	initialized: boolean;
	loadedModelIds: string[];
};

export type EngineDisposePayload = {
	reason?: EngineDisposeReason;
};

export type EngineDisposeResult = {
	disposed: boolean;
};

export type EngineStatusPayload = Record<string, never>;

export type EngineStatusResult = {
	status: EngineStatus;
	loadedModelIds: string[];
};

export type EngineLoadModelPayload = {
	modelId: string;
	revision: string;
	sourceLanguage: string;
	targetLanguage: string;
};

export type EngineLoadModelResult = WorkerModelLoadResult;

export type EngineUnloadModelPayload = WorkerModelUnloadPayload;

export type EngineUnloadModelResult = WorkerModelUnloadResult;

export type EngineTranslatePayload = WorkerTranslatePayload;

export type EngineTranslateResult = WorkerTranslateResult;

export type EngineCancelTranslationPayload = WorkerCancelPayload;

export type EngineCancelTranslationResult = WorkerCancelResult;

export const REQUEST_TYPES = [
	'translation.start',
	'translation.cancel',
	'translation.text.start',
	'translation.text.cancel',
	'catalog.pairStatuses',
	'dictionary.state',
	'dictionary.rule.list',
	'dictionary.rule.save',
	'dictionary.rule.delete',
	'dictionary.set.toggle',
	'dictionary.user.list',
	'dictionary.user.create',
	'dictionary.user.delete',
	'dictionary.user.toggle',
	'dictionary.user.word.add',
	'dictionary.user.word.update',
	'dictionary.user.word.delete',
	'translation.restore',
	'translation.resolveSource',
	'translation.startPage',
	'translation.stateQuery',
	'translation.stopPage',
	'translation.page.start',
	'translation.page.prepare',
	'translation.page.state',
	'translation.page.cancel',
	'translation.page.restore',
	'translation.page.download',
	'translation.page.downloadStatus',
	'translation.page.cancelDownload',
	'translation.page.hello',
	'translation.page.frames.sync',
	'translation.page.controlState',
	'translation.page.control',
	'translation.page.runtimeControlState',
	'translation.page.runtimeControl',
	'ui.page.sync',
	'ui.page.teardown',
	'elementRule.list',
	'elementRule.sites',
	'elementRule.save',
	'elementRule.toggle',
	'elementRule.remove',
	'ui.elementPicker.start',
	'ui.elementPicker.stop',
	'elementPicker.run',
	'ui.elementRule.preview',
	'elementRule.preview',
	'elementPicker.capture',
	'catalog.languages',
	'catalog.modelInfo',
	'model.check',
	'model.download',
	'model.cancelDownload',
	'model.delete',
	'model.deletePair',
	'model.cancelPairDownload',
	'model.operation.status',
	'engine.initialize',
	'engine.dispose',
	'engine.status',
	'engine.loadModel',
	'engine.unloadModel',
	'engine.translate',
	'engine.cancelTranslation',
	'zstd.push',
	'zstd.close',
] as const;

export type RequestType = (typeof REQUEST_TYPES)[number];

export function isRequestType(value: string): value is RequestType {
	return (REQUEST_TYPES as readonly string[]).includes(value);
}

export type RequestMap = {
	'translation.start': {
		request: TranslationStartPayload;
		response: TranslationResult;
	};

	'translation.cancel': {
		request: TranslationCancelPayload;
		response: TranslationCancelResult;
	};

	'translation.text.start': {
		request: TranslationTextStartPayload;
		response: TranslationResult;
	};

	'translation.text.cancel': {
		request: TranslationCancelPayload;
		response: TranslationCancelResult;
	};

	'translation.restore': {
		request: TranslationRestorePayload;
		response: TranslationRestoreResult;
	};

	'translation.resolveSource': {
		request: TranslationResolveSourcePayload;
		response: TranslationResolveSourceResult;
	};

	'translation.startPage': {
		request: TranslationStartPagePayload;
		response: TranslationStartPageResult;
	};

	'translation.stateQuery': {
		request: TranslationStateQueryPayload;
		response: TranslationStateQueryResult;
	};

	'translation.stopPage': {
		request: TranslationStopPagePayload;
		response: TranslationStopPageResult;
	};

	'translation.page.start': {
		request: TranslationPageStartPayload;
		response: TranslationPageStartResult;
	};

	'translation.page.prepare': {
		request: TranslationPagePreparePayload;
		response: TranslationPagePrepareResult;
	};

	'translation.page.cancelDownload': {
		request: TranslationPageCancelDownloadPayload;
		response: TranslationPageCancelDownloadResult;
	};

	'translation.page.state': {
		request: TranslationPageStatePayload;
		response: TranslationPageStateResult;
	};

	'translation.page.cancel': {
		request: TranslationPageCancelPayload;
		response: TranslationPageCancelResult;
	};

	'translation.page.restore': {
		request: TranslationPageRestorePayload;
		response: TranslationPageRestoreResult;
	};

	'translation.page.download': {
		request: TranslationPageDownloadPayload;
		response: TranslationPageDownloadResult;
	};

	'translation.page.downloadStatus': {
		request: TranslationPageDownloadStatusPayload;
		response: TranslationPageDownloadStatusResult;
	};

	'translation.page.hello': {
		request: TranslationPageHelloPayload;
		response: TranslationPageHelloResult;
	};

	'translation.page.frames.sync': {
		request: TranslationPageHelloPayload;
		response: TranslationPageHelloResult;
	};

	'translation.page.controlState': {
		request: Record<string, never>;
		response: PageControlStateResult;
	};
	'translation.page.control': { request: PageControlPayload; response: PageControlStateResult };
	'translation.page.runtimeControlState': {
		request: PageRuntimeControlStatePayload;
		response: PageRuntimeControlStateResult;
	};
	'translation.page.runtimeControl': {
		request: PageRuntimeControlPayload;
		response: PageRuntimeControlStateResult;
	};
	'elementRule.list': { request: ElementRuleListPayload; response: ElementRuleListResult };

	'elementRule.sites': { request: Record<string, never>; response: ElementRuleSitesResult };

	'elementRule.save': { request: ElementRuleSavePayload; response: ElementRuleSaveResult };

	'elementRule.toggle': { request: ElementRuleTogglePayload; response: ElementRuleToggleResult };

	'elementRule.remove': { request: ElementRuleRemovePayload; response: ElementRuleRemoveResult };

	'ui.elementPicker.start': {
		request: UiElementPickerStartPayload;
		response: UiElementPickerStartResult;
	};

	'ui.elementPicker.stop': {
		request: UiElementPickerStopPayload;
		response: UiElementPickerStopResult;
	};

	'elementPicker.run': {
		request: ElementPickerRunPayload;
		response: ElementPickerRunResult;
	};

	'ui.elementRule.preview': {
		request: UiElementRulePreviewPayload;
		response: UiElementRulePreviewResult;
	};

	'elementRule.preview': {
		request: ElementRulePreviewPayload;
		response: ElementRulePreviewResult;
	};

	'elementPicker.capture': {
		request: ElementPickerCapturePayload;
		response: ElementPickerCaptureResult;
	};

	'ui.page.sync': {
		request: UiPageSyncPayload;
		response: UiPageSyncResult;
	};

	'ui.page.teardown': {
		request: UiPageTeardownPayload;
		response: UiPageTeardownResult;
	};

	'catalog.languages': {
		request: CatalogLanguagesPayload;
		response: CatalogLanguagesResult;
	};

	'catalog.pairStatuses': {
		request: CatalogPairStatusesPayload;
		response: CatalogPairStatusesResult;
	};

	'catalog.modelInfo': {
		request: CatalogModelInfoPayload;
		response: CatalogModelInfoResult;
	};

	'dictionary.state': {
		request: DictionaryStatePayload;
		response: DictionaryStateResult;
	};

	'dictionary.rule.list': {
		request: DictionaryRuleListPayload;
		response: DictionaryRuleListResult;
	};

	'dictionary.rule.save': {
		request: DictionaryRuleSavePayload;
		response: DictionaryRuleSaveResult;
	};

	'dictionary.rule.delete': {
		request: DictionaryRuleDeletePayload;
		response: DictionaryRuleDeleteResult;
	};

	'dictionary.set.toggle': {
		request: DictionarySetTogglePayload;
		response: DictionarySetToggleResult;
	};
	'dictionary.user.list': {
		request: UserDictionaryListPayload;
		response: UserDictionaryListResult;
	};
	'dictionary.user.create': {
		request: UserDictionaryCreatePayload;
		response: UserDictionaryCreateResult;
	};
	'dictionary.user.delete': {
		request: UserDictionaryDeletePayload;
		response: UserDictionaryDeleteResult;
	};
	'dictionary.user.toggle': {
		request: UserDictionaryTogglePayload;
		response: UserDictionaryToggleResult;
	};
	'dictionary.user.word.add': {
		request: UserDictionaryWordAddPayload;
		response: UserDictionaryWordAddResult;
	};
	'dictionary.user.word.update': {
		request: UserDictionaryWordUpdatePayload;
		response: UserDictionaryWordUpdateResult;
	};
	'dictionary.user.word.delete': {
		request: UserDictionaryWordDeletePayload;
		response: UserDictionaryWordDeleteResult;
	};

	'model.check': {
		request: ModelCheckPayload;
		response: ModelCheckResult;
	};

	'model.download': {
		request: ModelDownloadPayload;
		response: ModelDownloadResult;
	};

	'model.cancelDownload': {
		request: ModelCancelDownloadPayload;
		response: ModelCancelDownloadResult;
	};

	'model.delete': {
		request: ModelDeletePayload;
		response: ModelDeleteResult;
	};

	'model.deletePair': {
		request: ModelDeletePairPayload;
		response: ModelDeletePairResult;
	};

	'model.cancelPairDownload': {
		request: ModelCancelPairDownloadPayload;
		response: ModelCancelPairDownloadResult;
	};

	'model.operation.status': {
		request: ModelOperationStatusPayload;
		response: ModelOperationStatusResult;
	};

	'engine.initialize': {
		request: EngineInitializePayload;
		response: EngineInitializeResult;
	};

	'engine.dispose': {
		request: EngineDisposePayload;
		response: EngineDisposeResult;
	};

	'engine.status': {
		request: EngineStatusPayload;
		response: EngineStatusResult;
	};

	'engine.loadModel': {
		request: EngineLoadModelPayload;
		response: EngineLoadModelResult;
	};

	'engine.unloadModel': {
		request: EngineUnloadModelPayload;
		response: EngineUnloadModelResult;
	};

	'engine.translate': {
		request: EngineTranslatePayload;
		response: EngineTranslateResult;
	};

	'engine.cancelTranslation': {
		request: EngineCancelTranslationPayload;
		response: EngineCancelTranslationResult;
	};

	'zstd.push': {
		request: ZstdPushPayload;
		response: ZstdPushResult;
	};

	'zstd.close': {
		request: ZstdClosePayload;
		response: ZstdCloseResult;
	};
};

export type RequestPayload<T extends RequestType> = RequestMap[T]['request'];

export type ResponseData<T extends RequestType> = RequestMap[T]['response'];

export const TRANSLATION_STAGES = ['queued', 'preparing', 'translating'] as const;

export type TranslationStage = (typeof TRANSLATION_STAGES)[number];

export const DOWNLOAD_STAGES = ['downloading', 'verifying', 'installing'] as const;

export type DownloadStage = (typeof DOWNLOAD_STAGES)[number];

export type TranslationProgressEvent = {
	requestId: string;
	tabId: number;
	frameId?: number;
	completed: number;
	total: number;
	percentage: number;
	stage: TranslationStage;
};

export type ModelDownloadProgressEvent = {
	operationId: string;
	modelId: string;
	downloadedBytes: number;
	totalBytes?: number;
	percentage?: number;
	stage: DownloadStage;
};

export type ModelDownloadCompletedEvent = {
	operationId: string;
	modelId: string;
};

export type ModelDownloadFailedEvent = {
	operationId: string;
	modelId: string;
	error: ProtocolError;
};

export type ModelStatusChangedEvent = {
	modelId: string;
	previousStatus?: ModelStatus;
	status: ModelStatus;
};

export type EngineStatusChangedEvent = {
	status: EngineStatus;
	loadedModelIds: string[];
};

export const EVENT_TYPES = [
	'translation.progress',
	'model.download.progress',
	'model.download.completed',
	'model.download.failed',
	'model.status.changed',
	'engine.status.changed',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export type EventMap = {
	'translation.progress': TranslationProgressEvent;
	'model.download.progress': ModelDownloadProgressEvent;
	'model.download.completed': ModelDownloadCompletedEvent;
	'model.download.failed': ModelDownloadFailedEvent;
	'model.status.changed': ModelStatusChangedEvent;
	'engine.status.changed': EngineStatusChangedEvent;
};

export type EventPayload<T extends EventType> = EventMap[T];
