import {
	validateElementPickerCapturePayload,
	validateElementPickerRunPayload,
	validateElementRuleListPayload,
	validateElementRulePreviewPayload,
	validateElementRuleRemovePayload,
	validateElementRuleSavePayload,
	validateElementRuleTogglePayload,
	validateUiElementPickerStartPayload,
	validateUiElementPickerStopPayload,
	validateUiElementRulePreviewPayload,
} from './element-rules';
import {
	validatePageControlPayload,
	validatePageRuntimeControlPayload,
	validatePageRuntimeControlStatePayload,
} from './page-control';
import {
	invalidMessage,
	invalidPayload,
	isBoolean,
	isNonEmptyString,
	isNonEmptyStringArray,
	isNonNegativeInteger,
	isOneOf,
	isRecord,
	isString,
	unknownMessageType,
	unsupportedProtocolVersion,
} from './common';
import { createSuccessResult, isSupportedProtocolVersion } from '../protocol';
import type { Result } from '../protocol';
import {
	DICTIONARY_NAME_MAX_LENGTH,
	DICTIONARY_RULE_TEXT_MAX_LENGTH,
	DICTIONARY_SET_ID_MAX_LENGTH,
	ENGINE_DISPOSE_REASONS,
	REQUEST_TYPES,
	TEXT_TRANSLATION_MAX_LENGTH,
	TRANSLATION_CANCEL_REASONS,
	TRANSLATION_INPUT_FORMATS,
} from '../messages';
import type {
	CatalogLanguagesPayload,
	CatalogModelInfoPayload,
	CatalogPairStatusesPayload,
	DictionaryRuleDeletePayload,
	DictionaryRuleListPayload,
	DictionaryRuleSavePayload,
	DictionarySetTogglePayload,
	DictionaryStatePayload,
	UserDictionaryCreatePayload,
	UserDictionaryDeletePayload,
	UserDictionaryListPayload,
	UserDictionaryTogglePayload,
	UserDictionaryWordAddPayload,
	UserDictionaryWordDeletePayload,
	UserDictionaryWordUpdatePayload,
	EngineCancelTranslationPayload,
	EngineDisposePayload,
	EngineInitializePayload,
	EngineLoadModelPayload,
	EngineStatusPayload,
	EngineTranslatePayload,
	EngineUnloadModelPayload,
	RequestPayload,
	RequestType,
	TranslationCancelPayload,
	TranslationPageCancelPayload,
	TranslationPageDownloadPayload,
	TranslationPageDownloadStatusPayload,
	TranslationPageHelloPayload,
	TranslationPagePreparePayload,
	TranslationPageCancelDownloadPayload,
	TranslationPageRestorePayload,
	TranslationPageStartPayload,
	TranslationPageStatePayload,
	TranslationResolveSourcePayload,
	TranslationRestorePayload,
	TranslationStartPagePayload,
	TranslationStartPayload,
	TranslationStateQueryPayload,
	TranslationStopPagePayload,
	TranslationTextStartPayload,
	UiPageSyncPayload,
	ZstdClosePayload,
	ZstdPushPayload,
} from '../messages';
export type ValidatedRequestMessage = {
	[T in RequestType]: {
		type: T;
		payload: RequestPayload<T>;
		requestId: string;
	};
}[RequestType];

export function validateTabFrameFields(
	value: Record<string, unknown>,
): Result<{ tabId: number; frameId?: number }> {
	if (!isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	if (value.frameId !== undefined && !isNonNegativeInteger(value.frameId)) {
		return invalidPayload('frameId must be a non-negative integer.');
	}

	const fields: { tabId: number; frameId?: number } = {
		tabId: value.tabId,
	};

	if (value.frameId !== undefined) {
		fields.frameId = value.frameId;
	}

	return createSuccessResult(fields);
}
function validateModelIdPayload(value: unknown): Result<{ modelId: string }> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	return createSuccessResult({ modelId: value.modelId });
}

function validateModelDownloadPayload(
	value: unknown,
): Result<{ modelId: string; consumerId?: string }> {
	const payload = validateModelIdPayload(value);
	if (!payload.success) {
		return payload;
	}

	const consumerId = (value as Record<string, unknown>)['consumerId'];
	if (consumerId !== undefined && !isNonEmptyString(consumerId)) {
		return invalidPayload('consumerId must be a non-empty string.');
	}

	return createSuccessResult({
		...payload.data,
		...(consumerId === undefined ? {} : { consumerId }),
	});
}

function validateLanguagePairPayload(
	value: unknown,
): Result<{ sourceLanguage: string; targetLanguage: string }> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	return createSuccessResult({
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
	});
}

function validateDeletePairPayload(
	value: unknown,
): Result<{ sourceLanguage: string; targetLanguage: string; force?: boolean }> {
	const pair = validateLanguagePairPayload(value);
	if (!pair.success) {
		return pair;
	}

	const force = (value as Record<string, unknown>)['force'];
	if (force !== undefined && !isBoolean(force)) {
		return invalidPayload('force must be a boolean.');
	}

	return createSuccessResult({
		...pair.data,
		...(force === undefined ? {} : { force }),
	});
}

function validateCancelPairPayload(
	value: unknown,
): Result<{ sourceLanguage: string; targetLanguage: string; consumerId?: string }> {
	const pair = validateLanguagePairPayload(value);
	if (!pair.success) {
		return pair;
	}

	const consumerId = (value as Record<string, unknown>)['consumerId'];
	if (consumerId !== undefined && !isNonEmptyString(consumerId)) {
		return invalidPayload('consumerId must be a non-empty string.');
	}

	return createSuccessResult({
		...pair.data,
		...(consumerId === undefined ? {} : { consumerId }),
	});
}

function validateOperationIdPayload(value: unknown): Result<{ operationId: string }> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	return createSuccessResult({ operationId: value.operationId });
}

const PAGE_SEGMENT_MAX_LENGTH = 10_000;
const MAX_DOWNLOAD_STATUS_OPERATION_IDS = 32;

function validateTranslationStartPayload(value: unknown): Result<TranslationStartPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.segmentId)) {
		return invalidPayload('segmentId must be a non-empty string.');
	}

	if (!isOneOf(value.format, TRANSLATION_INPUT_FORMATS)) {
		return invalidPayload('format must be either "text" or "html".');
	}

	if (!isNonNegativeInteger(value.generation)) {
		return invalidPayload('generation must be a non-negative integer.');
	}

	if (!isString(value.text)) {
		return invalidPayload('text must be a string.');
	}

	// Page segments are bounded by the segmenter, but the wire contract must
	// not let an allowed caller push an unbounded payload into the background.
	if (value.text.length > PAGE_SEGMENT_MAX_LENGTH) {
		return invalidPayload(`text must be at most ${PAGE_SEGMENT_MAX_LENGTH} UTF-16 code units.`);
	}

	const payload: TranslationStartPayload = {
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		segmentId: value.segmentId,
		format: value.format,
		generation: value.generation,
		text: value.text,
	};

	if (value.sessionId !== undefined) {
		if (!isNonEmptyString(value.sessionId))
			return invalidPayload('sessionId must be a non-empty string.');
		payload.sessionId = value.sessionId;
	}

	if (value.translationGeneration !== undefined) {
		if (
			!Number.isSafeInteger(value.translationGeneration) ||
			!isNonNegativeInteger(value.translationGeneration)
		)
			return invalidPayload('translationGeneration must be a non-negative safe integer.');
		payload.translationGeneration = value.translationGeneration;
	}

	return createSuccessResult(payload);
}

function validateTranslationTextStartPayload(value: unknown): Result<TranslationTextStartPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	if (!isString(value.text)) {
		return invalidPayload('text must be a string.');
	}

	if (value.text.length > TEXT_TRANSLATION_MAX_LENGTH) {
		return invalidPayload(`text must be at most ${TEXT_TRANSLATION_MAX_LENGTH} UTF-16 code units.`);
	}

	return createSuccessResult({
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		text: value.text,
	});
}

function validateTranslationCancelPayload(value: unknown): Result<TranslationCancelPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.targetRequestId)) {
		return invalidPayload('targetRequestId must be a non-empty string.');
	}

	if (value.reason !== undefined && !isOneOf(value.reason, TRANSLATION_CANCEL_REASONS)) {
		return invalidPayload('reason must be a known cancellation reason.');
	}

	const payload: TranslationCancelPayload = {
		targetRequestId: value.targetRequestId,
	};

	if (value.reason !== undefined) {
		payload.reason = value.reason;
	}

	if (value.sessionId !== undefined) {
		if (!isNonEmptyString(value.sessionId))
			return invalidPayload('sessionId must be a non-empty string.');

		payload.sessionId = value.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationRestorePayload(value: unknown): Result<TranslationRestorePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const tabFrame = validateTabFrameFields(value);

	if (!tabFrame.success) {
		return tabFrame;
	}

	const payload: TranslationRestorePayload = {
		tabId: tabFrame.data.tabId,
	};

	if (tabFrame.data.frameId !== undefined) {
		payload.frameId = tabFrame.data.frameId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	if (value.translationGeneration !== undefined) {
		if (
			!Number.isSafeInteger(value.translationGeneration) ||
			!isNonNegativeInteger(value.translationGeneration)
		) {
			return invalidPayload('translationGeneration must be a non-negative safe integer.');
		}

		payload.translationGeneration = value.translationGeneration;
	}

	return createSuccessResult(payload);
}

function validateExpectedTabId(value: Record<string, unknown>): Result<{ expectedTabId?: number }> {
	if (value.expectedTabId !== undefined) {
		if (!isNonNegativeInteger(value.expectedTabId)) {
			return invalidPayload('expectedTabId must be a non-negative integer.');
		}

		return createSuccessResult({ expectedTabId: value.expectedTabId });
	}

	return createSuccessResult({});
}

function validateOptionalSessionId(value: Record<string, unknown>): Result<{ sessionId?: string }> {
	if (value.sessionId === undefined) {
		return createSuccessResult({});
	}

	if (!isNonEmptyString(value.sessionId)) {
		return invalidPayload('sessionId must be a non-empty string.');
	}

	return createSuccessResult({ sessionId: value.sessionId });
}

function validateTranslationResolveSourcePayload(
	value: unknown,
): Result<TranslationResolveSourcePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const tabFrame = validateTabFrameFields(value);

	if (!tabFrame.success) {
		return tabFrame;
	}

	const payload: TranslationResolveSourcePayload = {
		tabId: tabFrame.data.tabId,
	};

	if (tabFrame.data.frameId !== undefined) {
		payload.frameId = tabFrame.data.frameId;
	}

	return createSuccessResult(payload);
}

function validateTranslationStartPagePayload(value: unknown): Result<TranslationStartPagePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const tabFrame = validateTabFrameFields(value);

	if (!tabFrame.success) {
		return tabFrame;
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	const payload: TranslationStartPagePayload = {
		tabId: tabFrame.data.tabId,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
	};

	if (tabFrame.data.frameId !== undefined) {
		payload.frameId = tabFrame.data.frameId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	// Optional because the field arrived with the dictionary layer: a start that carries no version
	// leaves the page on the version its last settled result reported.
	if (value.dictionaryFingerprint !== undefined) {
		if (!isNonEmptyString(value.dictionaryFingerprint)) {
			return invalidPayload('dictionaryFingerprint must be a non-empty string.');
		}

		payload.dictionaryFingerprint = value.dictionaryFingerprint;
	}

	if (value.translationGeneration !== undefined) {
		if (
			!Number.isSafeInteger(value.translationGeneration) ||
			!isNonNegativeInteger(value.translationGeneration)
		) {
			return invalidPayload('translationGeneration must be a non-negative safe integer.');
		}

		payload.translationGeneration = value.translationGeneration;
	}

	return createSuccessResult(payload);
}

function validateTranslationStateQueryPayload(
	value: unknown,
): Result<TranslationStateQueryPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const tabFrame = validateTabFrameFields(value);

	if (!tabFrame.success) {
		return tabFrame;
	}

	const payload: TranslationStateQueryPayload = {
		tabId: tabFrame.data.tabId,
	};

	if (tabFrame.data.frameId !== undefined) {
		payload.frameId = tabFrame.data.frameId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationStopPagePayload(value: unknown): Result<TranslationStopPagePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const tabFrame = validateTabFrameFields(value);

	if (!tabFrame.success) {
		return tabFrame;
	}

	const payload: TranslationStopPagePayload = {
		tabId: tabFrame.data.tabId,
	};

	if (tabFrame.data.frameId !== undefined) {
		payload.frameId = tabFrame.data.frameId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	if (value.translationGeneration !== undefined) {
		if (
			!Number.isSafeInteger(value.translationGeneration) ||
			!isNonNegativeInteger(value.translationGeneration)
		) {
			return invalidPayload('translationGeneration must be a non-negative safe integer.');
		}

		payload.translationGeneration = value.translationGeneration;
	}

	return createSuccessResult(payload);
}

function validateTranslationPageStartPayload(value: unknown): Result<TranslationPageStartPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	const expected = validateExpectedTabId(value);

	if (!expected.success) {
		return expected;
	}

	const payload: TranslationPageStartPayload = {
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
	};

	if (value.expectedTabId !== undefined) {
		payload.expectedTabId = expected.data.expectedTabId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationPagePreparePayload(
	value: unknown,
): Result<TranslationPagePreparePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	const expected = validateExpectedTabId(value);

	if (!expected.success) {
		return expected;
	}

	const payload: TranslationPagePreparePayload = {
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
	};

	if (value.expectedTabId !== undefined) {
		payload.expectedTabId = expected.data.expectedTabId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationPageCancelDownloadPayload(
	value: unknown,
): Result<TranslationPageCancelDownloadPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	const session = validateOptionalSessionId(value);
	if (!session.success) {
		return session;
	}

	return createSuccessResult({
		...session.data,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
	});
}

function validateTranslationPageStatePayload(value: unknown): Result<TranslationPageStatePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const keys = Object.keys(value);

	if (keys.some((key) => key !== 'sessionId')) {
		return invalidPayload('Payload may only contain sessionId.');
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	return createSuccessResult(session.data);
}

function validateTranslationPageCancelPayload(
	value: unknown,
): Result<TranslationPageCancelPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const expected = validateExpectedTabId(value);

	if (!expected.success) {
		return expected;
	}

	const payload: TranslationPageCancelPayload = {};

	if (value.expectedTabId !== undefined) {
		payload.expectedTabId = expected.data.expectedTabId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationPageRestorePayload(
	value: unknown,
): Result<TranslationPageRestorePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const expected = validateExpectedTabId(value);

	if (!expected.success) {
		return expected;
	}

	const payload: TranslationPageRestorePayload = {};

	if (value.expectedTabId !== undefined) {
		payload.expectedTabId = expected.data.expectedTabId;
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationPageDownloadPayload(
	value: unknown,
): Result<TranslationPageDownloadPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	const payload: TranslationPageDownloadPayload = {
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
	};

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationPageDownloadStatusPayload(
	value: unknown,
): Result<TranslationPageDownloadStatusPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	if (!isNonEmptyStringArray(value.operationIds)) {
		return invalidPayload('operationIds must be an array of non-empty strings.');
	}

	if (value.operationIds.length > MAX_DOWNLOAD_STATUS_OPERATION_IDS) {
		return invalidPayload(
			`operationIds must contain at most ${MAX_DOWNLOAD_STATUS_OPERATION_IDS} entries.`,
		);
	}

	const session = validateOptionalSessionId(value);

	if (!session.success) {
		return session;
	}

	const payload: TranslationPageDownloadStatusPayload = {
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		operationIds: [...value.operationIds],
	};

	if (session.data.sessionId !== undefined) {
		payload.sessionId = session.data.sessionId;
	}

	return createSuccessResult(payload);
}

function validateTranslationPageHelloPayload(value: unknown): Result<TranslationPageHelloPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.sessionId)) {
		return invalidPayload('sessionId must be a non-empty string.');
	}

	return createSuccessResult({ sessionId: value.sessionId });
}

function validateUiPageSyncPayload(value: unknown): Result<UiPageSyncPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (Object.keys(value).length > 0) {
		return invalidPayload('Payload must be empty.');
	}

	return createSuccessResult({});
}

function validateCatalogPairStatusesPayload(value: unknown): Result<CatalogPairStatusesPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (Object.keys(value).length > 0) {
		return invalidPayload('Payload must be empty.');
	}

	return createSuccessResult({});
}

function validateDictionaryStatePayload(value: unknown): Result<DictionaryStatePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (Object.keys(value).length > 0) {
		return invalidPayload('Payload must be empty.');
	}

	return createSuccessResult({});
}

// Both sides of the pair a rule set is read or written under; the runtime resolves them the way the
// translation path does, so an editing surface cannot store a row no translation consults.
function validateDictionaryRulePair(
	value: Record<string, unknown>,
): Result<{ source: string; target: string }> {
	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	if (value.sourceLanguage === value.targetLanguage) {
		return invalidPayload('A rule needs two different languages.');
	}

	return createSuccessResult({
		source: value.sourceLanguage,
		target: value.targetLanguage,
	});
}

function validateDictionaryRuleListPayload(value: unknown): Result<DictionaryRuleListPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const pair = validateDictionaryRulePair(value);

	if (!pair.success) {
		return pair;
	}

	return createSuccessResult({
		sourceLanguage: pair.data.source,
		targetLanguage: pair.data.target,
	});
}

function validateDictionaryRuleSavePayload(value: unknown): Result<DictionaryRuleSavePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const pair = validateDictionaryRulePair(value);

	if (!pair.success) {
		return pair;
	}

	if (!isNonEmptyString(value.source)) {
		return invalidPayload('source must be a non-empty string.');
	}

	if (!isNonEmptyString(value.target)) {
		return invalidPayload('target must be a non-empty string.');
	}

	if (value.source.length > DICTIONARY_RULE_TEXT_MAX_LENGTH) {
		return invalidPayload(
			`source must be at most ${DICTIONARY_RULE_TEXT_MAX_LENGTH} UTF-16 code units.`,
		);
	}

	if (value.target.length > DICTIONARY_RULE_TEXT_MAX_LENGTH) {
		return invalidPayload(
			`target must be at most ${DICTIONARY_RULE_TEXT_MAX_LENGTH} UTF-16 code units.`,
		);
	}

	if (value.id !== undefined && !isNonEmptyString(value.id)) {
		return invalidPayload('id must be a non-empty string.');
	}

	if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
		return invalidPayload('enabled must be a boolean.');
	}

	if (value.suppressed !== undefined && typeof value.suppressed !== 'boolean') {
		return invalidPayload('suppressed must be a boolean.');
	}

	const payload: DictionaryRuleSavePayload = {
		sourceLanguage: pair.data.source,
		targetLanguage: pair.data.target,
		source: value.source,
		target: value.target,
	};

	if (value.id !== undefined) {
		payload.id = value.id;
	}

	if (value.enabled !== undefined) {
		payload.enabled = value.enabled;
	}

	if (value.suppressed !== undefined) {
		payload.suppressed = value.suppressed;
	}

	return createSuccessResult(payload);
}

function validateDictionaryRuleDeletePayload(value: unknown): Result<DictionaryRuleDeletePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const pair = validateDictionaryRulePair(value);

	if (!pair.success) {
		return pair;
	}

	if (!isNonEmptyString(value.id)) {
		return invalidPayload('id must be a non-empty string.');
	}

	return createSuccessResult({
		sourceLanguage: pair.data.source,
		targetLanguage: pair.data.target,
		id: value.id,
	});
}

// The set is switched as a whole, so the request names it and states the position the user moved
// the switch to; there is nothing in this payload a phrase of the set could be changed by.
function validateDictionarySetTogglePayload(value: unknown): Result<DictionarySetTogglePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.setId)) {
		return invalidPayload('setId must be a non-empty string.');
	}

	if (value.setId.length > DICTIONARY_SET_ID_MAX_LENGTH) {
		return invalidPayload(
			`setId must be at most ${DICTIONARY_SET_ID_MAX_LENGTH} UTF-16 code units.`,
		);
	}

	if (!isBoolean(value.enabled)) {
		return invalidPayload('enabled must be a boolean.');
	}

	return createSuccessResult({ setId: value.setId, enabled: value.enabled });
}

function validateUserDictionaryListPayload(value: unknown): Result<UserDictionaryListPayload> {
	if (!isRecord(value) || Object.keys(value).length > 0) {
		return invalidPayload('Payload must be empty.');
	}

	return createSuccessResult({});
}

function validateUserDictionaryCreatePayload(value: unknown): Result<UserDictionaryCreatePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	const pair = validateDictionaryRulePair(value);

	if (!pair.success) {
		return pair;
	}

	if (!isNonEmptyString(value.name)) {
		return invalidPayload('name must be a non-empty string.');
	}

	const name = value.name.trim();
	if (name.length === 0 || name.length > DICTIONARY_NAME_MAX_LENGTH) {
		return invalidPayload(`name must contain 1 to ${DICTIONARY_NAME_MAX_LENGTH} characters.`);
	}

	return createSuccessResult({
		name,
		sourceLanguage: pair.data.source,
		targetLanguage: pair.data.target,
	});
}

function validateUserDictionaryDeletePayload(value: unknown): Result<UserDictionaryDeletePayload> {
	if (!isRecord(value) || !isNonEmptyString(value.id)) {
		return invalidPayload('id must be a non-empty string.');
	}

	return createSuccessResult({ id: value.id });
}

function validateUserDictionaryTogglePayload(value: unknown): Result<UserDictionaryTogglePayload> {
	if (!isRecord(value) || !isNonEmptyString(value.id) || !isBoolean(value.enabled)) {
		return invalidPayload('id and enabled are required.');
	}

	return createSuccessResult({ id: value.id, enabled: value.enabled });
}

function validateUserDictionaryWordAddPayload(
	value: unknown,
): Result<UserDictionaryWordAddPayload> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.dictionaryId) ||
		!isNonEmptyString(value.source) ||
		!isNonEmptyString(value.target)
	) {
		return invalidPayload('dictionaryId, source, and target are required.');
	}

	const source = value.source.trim();
	const target = value.target.trim();

	if (source.length === 0 || source.length > DICTIONARY_RULE_TEXT_MAX_LENGTH) {
		return invalidPayload(
			`source must contain 1 to ${DICTIONARY_RULE_TEXT_MAX_LENGTH} characters.`,
		);
	}

	if (target.length === 0 || target.length > DICTIONARY_RULE_TEXT_MAX_LENGTH) {
		return invalidPayload(
			`target must contain 1 to ${DICTIONARY_RULE_TEXT_MAX_LENGTH} characters.`,
		);
	}

	return createSuccessResult({ dictionaryId: value.dictionaryId, source, target });
}

function validateUserDictionaryWordDeletePayload(
	value: unknown,
): Result<UserDictionaryWordDeletePayload> {
	if (!isRecord(value) || !isNonEmptyString(value.dictionaryId) || !isNonEmptyString(value.id)) {
		return invalidPayload('dictionaryId and id are required.');
	}

	return createSuccessResult({ dictionaryId: value.dictionaryId, id: value.id });
}

function validateUserDictionaryWordUpdatePayload(
	value: unknown,
): Result<UserDictionaryWordUpdatePayload> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.dictionaryId) ||
		!isNonEmptyString(value.id) ||
		!isNonEmptyString(value.source) ||
		!isNonEmptyString(value.target)
	) {
		return invalidPayload('dictionaryId, id, source, and target are required.');
	}

	const source = value.source.trim();
	const target = value.target.trim();

	if (source.length === 0 || source.length > DICTIONARY_RULE_TEXT_MAX_LENGTH) {
		return invalidPayload(
			`source must contain 1 to ${DICTIONARY_RULE_TEXT_MAX_LENGTH} characters.`,
		);
	}

	if (target.length === 0 || target.length > DICTIONARY_RULE_TEXT_MAX_LENGTH) {
		return invalidPayload(
			`target must contain 1 to ${DICTIONARY_RULE_TEXT_MAX_LENGTH} characters.`,
		);
	}

	return createSuccessResult({
		dictionaryId: value.dictionaryId,
		id: value.id,
		source,
		target,
	});
}

function validateCatalogModelInfoPayload(value: unknown): Result<CatalogModelInfoPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	return createSuccessResult({ modelId: value.modelId });
}

function validateCatalogLanguagesPayload(value: unknown): Result<CatalogLanguagesPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (Object.keys(value).length > 0) {
		return invalidPayload('Payload must be empty.');
	}

	return createSuccessResult({});
}

function validateEngineInitializePayload(value: unknown): Result<EngineInitializePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (Object.keys(value).length > 0) {
		return invalidPayload('Payload must be empty.');
	}

	return createSuccessResult({});
}

function validateEngineDisposePayload(value: unknown): Result<EngineDisposePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (value.reason !== undefined && !isOneOf(value.reason, ENGINE_DISPOSE_REASONS)) {
		return invalidPayload('reason must be a known dispose reason.');
	}

	const payload: EngineDisposePayload = {};

	if (value.reason !== undefined) {
		payload.reason = value.reason;
	}

	return createSuccessResult(payload);
}

function validateEngineStatusPayload(value: unknown): Result<EngineStatusPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (Object.keys(value).length > 0) {
		return invalidPayload('Payload must be empty.');
	}

	return createSuccessResult({});
}

function validateEngineLoadModelPayload(value: unknown): Result<EngineLoadModelPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isNonEmptyString(value.revision)) {
		return invalidPayload('revision must be a non-empty string.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	return createSuccessResult({
		modelId: value.modelId,
		revision: value.revision,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
	});
}

function validateEngineUnloadModelPayload(value: unknown): Result<EngineUnloadModelPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	return createSuccessResult({ modelId: value.modelId });
}

function validateEngineTranslatePayload(value: unknown): Result<EngineTranslatePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (
		!isNonEmptyStringArray(value.modelIds) ||
		value.modelIds.length === 0 ||
		value.modelIds.length > 2
	) {
		return invalidPayload('modelIds must contain one or two non-empty strings.');
	}

	if (!isNonEmptyStringArray(value.segments) || value.segments.length === 0) {
		return invalidPayload('segments must be a non-empty string array.');
	}

	if (value.options !== undefined && !isTranslationOptions(value.options)) {
		return invalidPayload('options may only contain html and alignment booleans.');
	}

	const payload: EngineTranslatePayload = {
		modelIds: value.modelIds,
		segments: value.segments,
	};

	if (value.options !== undefined) {
		payload.options = value.options;
	}

	return createSuccessResult(payload);
}

function isTranslationOptions(value: unknown): value is EngineTranslatePayload['options'] {
	if (!isRecord(value)) {
		return false;
	}

	if (value.html !== undefined && !isBoolean(value.html)) {
		return false;
	}

	if (value.alignment !== undefined && !isBoolean(value.alignment)) {
		return false;
	}

	return true;
}

function validateEngineCancelTranslationPayload(
	value: unknown,
): Result<EngineCancelTranslationPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.targetRequestId)) {
		return invalidPayload('targetRequestId must be a non-empty string.');
	}

	if (value.reason !== undefined && !isOneOf(value.reason, TRANSLATION_CANCEL_REASONS)) {
		return invalidPayload('reason must be a known cancellation reason.');
	}

	const payload: EngineCancelTranslationPayload = {
		targetRequestId: value.targetRequestId,
	};

	if (value.reason !== undefined) {
		payload.reason = value.reason;
	}

	return createSuccessResult(payload);
}

function validateZstdPushPayload(value: unknown): Result<ZstdPushPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.decoderId)) {
		return invalidPayload('decoderId must be a non-empty string.');
	}

	if (typeof value.chunk !== 'string') {
		return invalidPayload('chunk must be a base64 string.');
	}

	if (!isBoolean(value.last)) {
		return invalidPayload('last must be a boolean.');
	}

	if (
		typeof value.maxDecodedBytes !== 'number' ||
		!Number.isSafeInteger(value.maxDecodedBytes) ||
		value.maxDecodedBytes <= 0
	) {
		return invalidPayload('maxDecodedBytes must be a positive safe integer.');
	}

	return createSuccessResult({
		decoderId: value.decoderId,
		chunk: value.chunk,
		last: value.last,
		maxDecodedBytes: value.maxDecodedBytes,
	});
}

function validateZstdClosePayload(value: unknown): Result<ZstdClosePayload> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.decoderId)) {
		return invalidPayload('decoderId must be a non-empty string.');
	}

	return createSuccessResult({ decoderId: value.decoderId });
}

export function validateRequestMessage(value: unknown): Result<ValidatedRequestMessage> {
	if (!isRecord(value)) {
		return invalidMessage('Message must be an object.');
	}

	if (!isSupportedProtocolVersion(value.protocolVersion)) {
		return unsupportedProtocolVersion();
	}

	if (!isOneOf(value.type, REQUEST_TYPES)) {
		return unknownMessageType();
	}

	if (!isNonEmptyString(value.requestId)) {
		return invalidMessage('requestId must be a non-empty string.');
	}

	switch (value.type) {
		case 'translation.start': {
			const payload = validateTranslationStartPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.start',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.cancel': {
			const payload = validateTranslationCancelPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.cancel',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.text.start': {
			const payload = validateTranslationTextStartPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.text.start',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.text.cancel': {
			const payload = validateTranslationCancelPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.text.cancel',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.restore': {
			const payload = validateTranslationRestorePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.restore',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.resolveSource': {
			const payload = validateTranslationResolveSourcePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.resolveSource',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.startPage': {
			const payload = validateTranslationStartPagePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.startPage',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.stateQuery': {
			const payload = validateTranslationStateQueryPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.stateQuery',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.stopPage': {
			const payload = validateTranslationStopPagePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.stopPage',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.start': {
			const payload = validateTranslationPageStartPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.start',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.prepare': {
			const payload = validateTranslationPagePreparePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.prepare',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.cancelDownload': {
			const payload = validateTranslationPageCancelDownloadPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.cancelDownload',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.state': {
			const payload = validateTranslationPageStatePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.state',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.cancel': {
			const payload = validateTranslationPageCancelPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.cancel',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.restore': {
			const payload = validateTranslationPageRestorePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.restore',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.download': {
			const payload = validateTranslationPageDownloadPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.download',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.downloadStatus': {
			const payload = validateTranslationPageDownloadStatusPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.page.downloadStatus',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.hello':
		case 'translation.page.frames.sync': {
			const payload = validateTranslationPageHelloPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: value.type,
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'translation.page.controlState': {
			const payload = validateUiPageSyncPayload(value.payload);
			if (!payload.success) {
				return payload;
			}
			return createSuccessResult({
				type: 'translation.page.controlState',
				payload: payload.data,
				requestId: value.requestId,
			});
		}
		case 'translation.page.control': {
			const payload = validatePageControlPayload(value.payload);
			if (!payload.success) {
				return payload;
			}
			return createSuccessResult({
				type: 'translation.page.control',
				payload: payload.data,
				requestId: value.requestId,
			});
		}
		case 'translation.page.runtimeControlState': {
			const payload = validatePageRuntimeControlStatePayload(value.payload);
			if (!payload.success) {
				return payload;
			}
			return createSuccessResult({
				type: 'translation.page.runtimeControlState',
				payload: payload.data,
				requestId: value.requestId,
			});
		}
		case 'translation.page.runtimeControl': {
			const payload = validatePageRuntimeControlPayload(value.payload);
			if (!payload.success) {
				return payload;
			}
			return createSuccessResult({
				type: 'translation.page.runtimeControl',
				payload: payload.data,
				requestId: value.requestId,
			});
		}
		case 'ui.page.sync': {
			const payload = validateUiPageSyncPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'ui.page.sync',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'ui.page.teardown': {
			const payload = validateTranslationStopPagePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'ui.page.teardown',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementRule.list': {
			const payload = validateElementRuleListPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'elementRule.list',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementRule.save': {
			const payload = validateElementRuleSavePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'elementRule.save',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementRule.toggle': {
			const payload = validateElementRuleTogglePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'elementRule.toggle',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementRule.remove': {
			const payload = validateElementRuleRemovePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'elementRule.remove',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementRule.sites': {
			return createSuccessResult({
				type: 'elementRule.sites',
				payload: {},
				requestId: value.requestId,
			});
		}

		case 'ui.elementPicker.start': {
			const payload = validateUiElementPickerStartPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'ui.elementPicker.start',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'ui.elementPicker.stop': {
			const payload = validateUiElementPickerStopPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'ui.elementPicker.stop',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementPicker.run': {
			const payload = validateElementPickerRunPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'elementPicker.run',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementRule.preview': {
			const payload = validateElementRulePreviewPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'elementRule.preview',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'ui.elementRule.preview': {
			const payload = validateUiElementRulePreviewPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'ui.elementRule.preview',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'elementPicker.capture': {
			const payload = validateElementPickerCapturePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'elementPicker.capture',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'catalog.pairStatuses': {
			const payload = validateCatalogPairStatusesPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'catalog.pairStatuses',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'catalog.modelInfo': {
			const payload = validateCatalogModelInfoPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'catalog.modelInfo',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.state': {
			const payload = validateDictionaryStatePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'dictionary.state',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.rule.list': {
			const payload = validateDictionaryRuleListPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'dictionary.rule.list',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.rule.save': {
			const payload = validateDictionaryRuleSavePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'dictionary.rule.save',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.rule.delete': {
			const payload = validateDictionaryRuleDeletePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'dictionary.rule.delete',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.set.toggle': {
			const payload = validateDictionarySetTogglePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'dictionary.set.toggle',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.user.list': {
			const payload = validateUserDictionaryListPayload(value.payload);
			if (!payload.success) return payload;
			return createSuccessResult({
				type: 'dictionary.user.list',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.user.create': {
			const payload = validateUserDictionaryCreatePayload(value.payload);
			if (!payload.success) return payload;
			return createSuccessResult({
				type: 'dictionary.user.create',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.user.delete': {
			const payload = validateUserDictionaryDeletePayload(value.payload);
			if (!payload.success) return payload;
			return createSuccessResult({
				type: 'dictionary.user.delete',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.user.toggle': {
			const payload = validateUserDictionaryTogglePayload(value.payload);
			if (!payload.success) return payload;
			return createSuccessResult({
				type: 'dictionary.user.toggle',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.user.word.add': {
			const payload = validateUserDictionaryWordAddPayload(value.payload);
			if (!payload.success) return payload;
			return createSuccessResult({
				type: 'dictionary.user.word.add',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.user.word.update': {
			const payload = validateUserDictionaryWordUpdatePayload(value.payload);
			if (!payload.success) return payload;
			return createSuccessResult({
				type: 'dictionary.user.word.update',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'dictionary.user.word.delete': {
			const payload = validateUserDictionaryWordDeletePayload(value.payload);
			if (!payload.success) return payload;
			return createSuccessResult({
				type: 'dictionary.user.word.delete',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'catalog.languages': {
			const payload = validateCatalogLanguagesPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'catalog.languages',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'model.check': {
			const payload = validateModelIdPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.check',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'model.download': {
			const payload = validateModelDownloadPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.download',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'model.cancelDownload': {
			const payload = validateOperationIdPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.cancelDownload',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'model.delete': {
			const payload = validateModelIdPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.delete',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'model.deletePair': {
			const payload = validateDeletePairPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.deletePair',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'model.cancelPairDownload': {
			const payload = validateCancelPairPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.cancelPairDownload',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'model.operation.status': {
			const payload = validateOperationIdPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.operation.status',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'engine.initialize': {
			const payload = validateEngineInitializePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.initialize',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'engine.dispose': {
			const payload = validateEngineDisposePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.dispose',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'engine.status': {
			const payload = validateEngineStatusPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.status',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'engine.loadModel': {
			const payload = validateEngineLoadModelPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.loadModel',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'engine.unloadModel': {
			const payload = validateEngineUnloadModelPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.unloadModel',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'engine.translate': {
			const payload = validateEngineTranslatePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.translate',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'engine.cancelTranslation': {
			const payload = validateEngineCancelTranslationPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.cancelTranslation',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'zstd.push': {
			const payload = validateZstdPushPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'zstd.push',
				payload: payload.data,
				requestId: value.requestId,
			});
		}

		case 'zstd.close': {
			const payload = validateZstdClosePayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'zstd.close',
				payload: payload.data,
				requestId: value.requestId,
			});
		}
	}
}
