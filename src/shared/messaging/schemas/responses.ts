import {
	invalidMessage,
	invalidPayload,
	isBoolean,
	isNonEmptyString,
	isNonEmptyStringArray,
	isNonNegativeInteger,
	isNumber,
	isOneOf,
	isRecord,
	isString,
	isTranslationRoute,
	unsupportedProtocolVersion,
	validateProtocolError,
} from './common';
import { createErrorResult, createSuccessResult, isSupportedProtocolVersion } from '../protocol';
import type { ResponseMessage, Result } from '../protocol';
import { ENGINE_STATUSES, MODEL_STATUSES, OPERATION_STATUSES } from '../messages';
import type {
	EngineCancelTranslationResult,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineLoadModelResult,
	EngineStatusResult,
	EngineTranslateResult,
	EngineUnloadModelResult,
	ModelCancelDownloadResult,
	ModelCheckResult,
	ModelDeleteResult,
	ModelDownloadResult,
	ModelOperationStatusResult,
	RequestType,
	ResponseData,
	TranslationCancelResult,
	TranslationRestoreResult,
	TranslationResult,
	ZstdCloseResult,
	ZstdPushResult,
} from '../messages';
function validateTranslationResult(value: unknown): Result<TranslationResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.translatedText)) {
		return invalidPayload('translatedText must be a non-empty string.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	if (!isTranslationRoute(value.route)) {
		return invalidPayload('route must contain languages and modelIds string arrays.');
	}

	const result: TranslationResult = {
		translatedText: value.translatedText,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		route: value.route,
	};

	return createSuccessResult(result);
}

function validateTranslationCancelResult(value: unknown): Result<TranslationCancelResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.cancelled)) {
		return invalidPayload('cancelled must be a boolean.');
	}

	return createSuccessResult({ cancelled: value.cancelled });
}

function validateTranslationRestoreResult(value: unknown): Result<TranslationRestoreResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.restored)) {
		return invalidPayload('restored must be a boolean.');
	}

	return createSuccessResult({ restored: value.restored });
}

function validateModelCheckResult(value: unknown): Result<ModelCheckResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isBoolean(value.available)) {
		return invalidPayload('available must be a boolean.');
	}

	if (!isOneOf(value.status, MODEL_STATUSES)) {
		return invalidPayload('status must be a known model status.');
	}

	return createSuccessResult({
		modelId: value.modelId,
		available: value.available,
		status: value.status,
	});
}

function validateModelDownloadResult(value: unknown): Result<ModelDownloadResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	if (value.status !== 'accepted') {
		return invalidPayload('status must be "accepted".');
	}

	const result: ModelDownloadResult = {
		operationId: value.operationId,
		status: 'accepted',
	};

	return createSuccessResult(result);
}

function validateModelCancelDownloadResult(value: unknown): Result<ModelCancelDownloadResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.cancelled)) {
		return invalidPayload('cancelled must be a boolean.');
	}

	return createSuccessResult({ cancelled: value.cancelled });
}

function validateModelDeleteResult(value: unknown): Result<ModelDeleteResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isBoolean(value.deleted)) {
		return invalidPayload('deleted must be a boolean.');
	}

	return createSuccessResult({
		modelId: value.modelId,
		deleted: value.deleted,
	});
}

function validateModelOperationStatusResult(value: unknown): Result<ModelOperationStatusResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isOneOf(value.status, OPERATION_STATUSES)) {
		return invalidPayload('status must be a known operation status.');
	}

	if (!isNonNegativeInteger(value.downloadedBytes)) {
		return invalidPayload('downloadedBytes must be a non-negative integer.');
	}

	if (value.totalBytes !== undefined && !isNonNegativeInteger(value.totalBytes)) {
		return invalidPayload('totalBytes must be a non-negative integer.');
	}

	const result: ModelOperationStatusResult = {
		operationId: value.operationId,
		modelId: value.modelId,
		status: value.status,
		downloadedBytes: value.downloadedBytes,
	};

	if (value.totalBytes !== undefined) {
		result.totalBytes = value.totalBytes;
	}

	if (value.error !== undefined) {
		const error = validateProtocolError(value.error);

		if (!error.success) {
			return error;
		}

		result.error = error.data;
	}

	return createSuccessResult(result);
}

function validateEngineInitializeResult(value: unknown): Result<EngineInitializeResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.initialized)) {
		return invalidPayload('initialized must be a boolean.');
	}

	if (!isNonEmptyStringArray(value.loadedModelIds)) {
		return invalidPayload('loadedModelIds must be an array of non-empty strings.');
	}

	return createSuccessResult({
		initialized: value.initialized,
		loadedModelIds: value.loadedModelIds,
	});
}

function validateEngineDisposeResult(value: unknown): Result<EngineDisposeResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.disposed)) {
		return invalidPayload('disposed must be a boolean.');
	}

	return createSuccessResult({ disposed: value.disposed });
}

function validateEngineStatusResult(value: unknown): Result<EngineStatusResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isOneOf(value.status, ENGINE_STATUSES)) {
		return invalidPayload('status must be a known engine status.');
	}

	if (!isNonEmptyStringArray(value.loadedModelIds)) {
		return invalidPayload('loadedModelIds must be an array of non-empty strings.');
	}

	return createSuccessResult({
		status: value.status,
		loadedModelIds: value.loadedModelIds,
	});
}

function validateEngineLoadModelResult(value: unknown): Result<EngineLoadModelResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isBoolean(value.reused)) {
		return invalidPayload('reused must be a boolean.');
	}

	return createSuccessResult({ modelId: value.modelId, reused: value.reused });
}

function validateEngineUnloadModelResult(value: unknown): Result<EngineUnloadModelResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.unloaded)) {
		return invalidPayload('unloaded must be a boolean.');
	}

	return createSuccessResult({ unloaded: value.unloaded });
}

function validateEngineTranslateResult(value: unknown): Result<EngineTranslateResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!Array.isArray(value.segments) || !value.segments.every(isTranslatedSegment)) {
		return invalidPayload('segments must contain translated segments with index correlation.');
	}

	return createSuccessResult({ segments: value.segments });
}

function isTranslatedSegment(value: unknown): value is EngineTranslateResult['segments'][number] {
	if (!isRecord(value)) {
		return false;
	}

	if (!isNumber(value.index) || !Number.isSafeInteger(value.index) || value.index < 0) {
		return false;
	}

	if (!isString(value.text)) {
		return false;
	}

	if (!Array.isArray(value.sentences) || !value.sentences.every(isSentenceRangePair)) {
		return false;
	}

	return true;
}

function isSentenceRangePair(value: unknown): boolean {
	if (!isRecord(value)) {
		return false;
	}

	return isSentenceRange(value.source) && isSentenceRange(value.target);
}

function isSentenceRange(value: unknown): value is { begin: number; end: number } {
	if (!isRecord(value)) {
		return false;
	}

	return isNumber(value.begin) && isNumber(value.end);
}

function validateEngineCancelTranslationResult(
	value: unknown,
): Result<EngineCancelTranslationResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.cancelled)) {
		return invalidPayload('cancelled must be a boolean.');
	}

	return createSuccessResult({ cancelled: value.cancelled });
}

function validateZstdCloseResult(value: unknown): Result<ZstdCloseResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.closed)) {
		return invalidPayload('closed must be a boolean.');
	}

	return createSuccessResult({ closed: value.closed });
}

function validateZstdPushResult(value: unknown): Result<ZstdPushResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!Array.isArray(value.chunks) || value.chunks.some((chunk) => typeof chunk !== 'string')) {
		return invalidPayload('chunks must be an array of base64 strings.');
	}

	return createSuccessResult({ chunks: value.chunks });
}

const RESPONSE_DATA_VALIDATORS: {
	[T in RequestType]: (value: unknown) => Result<ResponseData<T>>;
} = {
	'translation.start': validateTranslationResult,
	'translation.cancel': validateTranslationCancelResult,
	'translation.restore': validateTranslationRestoreResult,
	'model.check': validateModelCheckResult,
	'model.download': validateModelDownloadResult,
	'model.cancelDownload': validateModelCancelDownloadResult,
	'model.delete': validateModelDeleteResult,
	'model.operation.status': validateModelOperationStatusResult,
	'engine.initialize': validateEngineInitializeResult,
	'engine.dispose': validateEngineDisposeResult,
	'engine.status': validateEngineStatusResult,
	'engine.loadModel': validateEngineLoadModelResult,
	'engine.unloadModel': validateEngineUnloadModelResult,
	'engine.translate': validateEngineTranslateResult,
	'engine.cancelTranslation': validateEngineCancelTranslationResult,
	'zstd.push': validateZstdPushResult,
	'zstd.close': validateZstdCloseResult,
};

export function validateResponseData<T extends RequestType>(
	type: T,
	value: unknown,
): Result<ResponseData<T>> {
	const validator = RESPONSE_DATA_VALIDATORS[type];

	return validator(value);
}

function validateResponseResult(value: unknown): Result<Result<unknown>> {
	if (!isRecord(value)) {
		return invalidPayload('Result must be an object.');
	}

	if (!isBoolean(value.success)) {
		return invalidPayload('success must be a boolean.');
	}

	if (value.success) {
		if (!('data' in value)) {
			return invalidPayload('Successful result must contain data.');
		}

		return createSuccessResult({ success: true, data: value.data });
	}

	const error = validateProtocolError(value.error);

	if (!error.success) {
		return error;
	}

	return createSuccessResult(createErrorResult(error.data));
}

export function validateResponseMessage(value: unknown): Result<ResponseMessage<unknown>> {
	if (!isRecord(value)) {
		return invalidMessage('Message must be an object.');
	}

	if (!isSupportedProtocolVersion(value.protocolVersion)) {
		return unsupportedProtocolVersion();
	}

	if (value.type !== 'response') {
		return invalidMessage('type must be "response".');
	}

	if (!isNonEmptyString(value.requestId)) {
		return invalidMessage('requestId must be a non-empty string.');
	}

	const payload = validateResponseResult(value.payload);

	if (!payload.success) {
		return payload;
	}

	return createSuccessResult({
		protocolVersion: value.protocolVersion,
		type: 'response',
		requestId: value.requestId,
		payload: payload.data,
	});
}
