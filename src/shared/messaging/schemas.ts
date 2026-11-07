import { createProtocolError, ERROR_CODES } from './errors';
import type { ProtocolError } from './errors';
import {
	ENGINE_DISPOSE_REASONS,
	ENGINE_STATUSES,
	MODEL_STATUSES,
	OPERATION_STATUSES,
	REQUEST_TYPES,
	TRANSLATION_CANCEL_REASONS,
} from './messages';
import type {
	EngineCancelTranslationPayload,
	EngineCancelTranslationResult,
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializePayload,
	EngineInitializeResult,
	EngineLoadModelPayload,
	EngineLoadModelResult,
	EngineStatusPayload,
	EngineStatusResult,
	EngineTranslatePayload,
	EngineTranslateResult,
	EngineUnloadModelPayload,
	EngineUnloadModelResult,
	ModelCancelDownloadResult,
	ModelCheckResult,
	ModelDeleteResult,
	ModelDownloadResult,
	ModelOperationStatusResult,
	ZstdPushPayload,
	ZstdPushResult,
	ZstdClosePayload,
	ZstdCloseResult,
	RequestPayload,
	RequestType,
	ResponseData,
	TranslationCancelPayload,
	TranslationCancelResult,
	TranslationRestorePayload,
	TranslationRestoreResult,
	TranslationRoute,
	TranslationStartPayload,
	TranslationResult,
} from './messages';
import { DOWNLOAD_STAGES, EVENT_TYPES, TRANSLATION_STAGES } from './events';
import type {
	EventPayload,
	EventType,
	EngineStatusChangedEvent,
	ModelDownloadCompletedEvent,
	ModelDownloadFailedEvent,
	ModelDownloadProgressEvent,
	ModelStatusChangedEvent,
	TranslationProgressEvent,
} from './events';
import {
	createErrorResult,
	createSuccessResult,
	isSupportedProtocolVersion,
	PROTOCOL_VERSION,
} from './protocol';
import type { ResponseMessage, Result } from './protocol';

export type ValidatedRequestMessage = {
	[T in RequestType]: {
		type: T;
		payload: RequestPayload<T>;
		requestId: string;
	};
}[RequestType];

export type ValidatedEventMessage = {
	[T in EventType]: {
		type: T;
		payload: EventPayload<T>;
		eventId: string;
		timestamp: number;
	};
}[EventType];

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
	return typeof value === 'string';
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isNonEmptyStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every(isNonEmptyString);
}

function isNumber(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

function isSafeInteger(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value);
}

function isNonNegativeInteger(value: unknown): value is number {
	return isSafeInteger(value) && value >= 0;
}

function isPercentage(value: unknown): value is number {
	return isNumber(value) && value >= 0 && value <= 100;
}

function isBoolean(value: unknown): value is boolean {
	return typeof value === 'boolean';
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
	const candidates: readonly string[] = allowed;

	return isString(value) && candidates.includes(value);
}

function invalidMessage(message: string): Result<never> {
	return createErrorResult(createProtocolError('INVALID_MESSAGE', message));
}

function invalidPayload(message: string): Result<never> {
	return createErrorResult(createProtocolError('INVALID_PAYLOAD', message));
}

function unsupportedProtocolVersion(): Result<never> {
	return createErrorResult(
		createProtocolError(
			'UNSUPPORTED_PROTOCOL_VERSION',
			'Message protocol version is not supported.',
			{
				details: { supportedVersion: PROTOCOL_VERSION },
			},
		),
	);
}

function unknownMessageType(): Result<never> {
	return createErrorResult(
		createProtocolError('UNKNOWN_MESSAGE_TYPE', 'Message type is not known.'),
	);
}

export function validateProtocolError(value: unknown): Result<ProtocolError> {
	if (!isRecord(value)) {
		return invalidPayload('Protocol error must be an object.');
	}

	if (!isOneOf(value.code, ERROR_CODES)) {
		return invalidPayload('code must be a known error code.');
	}

	if (!isNonEmptyString(value.message)) {
		return invalidPayload('message must be a non-empty string.');
	}

	if (!isBoolean(value.retryable)) {
		return invalidPayload('retryable must be a boolean.');
	}

	const error: ProtocolError = {
		code: value.code,
		message: value.message,
		retryable: value.retryable,
	};

	if (value.details !== undefined) {
		error.details = value.details;
	}

	return createSuccessResult(error);
}

function validateTabFrameFields(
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

function isTranslationRoute(value: unknown): value is TranslationRoute {
	if (!isRecord(value)) {
		return false;
	}

	return isNonEmptyStringArray(value.languages) && isNonEmptyStringArray(value.modelIds);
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

function validateOperationIdPayload(value: unknown): Result<{ operationId: string }> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	return createSuccessResult({ operationId: value.operationId });
}

function validateTranslationStartPayload(value: unknown): Result<TranslationStartPayload> {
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

	if (!isString(value.text)) {
		return invalidPayload('text must be a string.');
	}

	if (value.route !== undefined && !isTranslationRoute(value.route)) {
		return invalidPayload('route must contain languages and modelIds string arrays.');
	}

	const payload: TranslationStartPayload = {
		tabId: tabFrame.data.tabId,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		text: value.text,
	};

	if (tabFrame.data.frameId !== undefined) {
		payload.frameId = tabFrame.data.frameId;
	}

	if (value.route !== undefined) {
		payload.route = value.route;
	}

	return createSuccessResult(payload);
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

	return createSuccessResult(payload);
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

function validateTranslationProgressPayload(value: unknown): Result<TranslationProgressEvent> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.requestId)) {
		return invalidPayload('requestId must be a non-empty string.');
	}

	if (!isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	if (value.frameId !== undefined && !isNonNegativeInteger(value.frameId)) {
		return invalidPayload('frameId must be a non-negative integer.');
	}

	if (!isNonNegativeInteger(value.completed)) {
		return invalidPayload('completed must be a non-negative integer.');
	}

	if (!isSafeInteger(value.total) || value.total <= 0) {
		return invalidPayload('total must be an integer greater than zero.');
	}

	if (!isPercentage(value.percentage)) {
		return invalidPayload('percentage must be a number between 0 and 100.');
	}

	if (!isOneOf(value.stage, TRANSLATION_STAGES)) {
		return invalidPayload('stage must be a known translation stage.');
	}

	const payload: TranslationProgressEvent = {
		requestId: value.requestId,
		tabId: value.tabId,
		completed: value.completed,
		total: value.total,
		percentage: value.percentage,
		stage: value.stage,
	};

	if (value.frameId !== undefined) {
		payload.frameId = value.frameId;
	}

	return createSuccessResult(payload);
}

function validateModelDownloadProgressPayload(value: unknown): Result<ModelDownloadProgressEvent> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isNonNegativeInteger(value.downloadedBytes)) {
		return invalidPayload('downloadedBytes must be a non-negative integer.');
	}

	if (value.totalBytes !== undefined && !isNonNegativeInteger(value.totalBytes)) {
		return invalidPayload('totalBytes must be a non-negative integer.');
	}

	if (value.percentage !== undefined && !isPercentage(value.percentage)) {
		return invalidPayload('percentage must be a number between 0 and 100.');
	}

	if (!isOneOf(value.stage, DOWNLOAD_STAGES)) {
		return invalidPayload('stage must be a known download stage.');
	}

	const payload: ModelDownloadProgressEvent = {
		operationId: value.operationId,
		modelId: value.modelId,
		downloadedBytes: value.downloadedBytes,
		stage: value.stage,
	};

	if (value.totalBytes !== undefined) {
		payload.totalBytes = value.totalBytes;
	}

	if (value.percentage !== undefined) {
		payload.percentage = value.percentage;
	}

	return createSuccessResult(payload);
}

function validateModelDownloadCompletedPayload(
	value: unknown,
): Result<ModelDownloadCompletedEvent> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	const payload: ModelDownloadCompletedEvent = {
		operationId: value.operationId,
		modelId: value.modelId,
	};

	return createSuccessResult(payload);
}

function validateModelDownloadFailedPayload(value: unknown): Result<ModelDownloadFailedEvent> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	const error = validateProtocolError(value.error);

	if (!error.success) {
		return error;
	}

	const payload: ModelDownloadFailedEvent = {
		operationId: value.operationId,
		modelId: value.modelId,
		error: error.data,
	};

	return createSuccessResult(payload);
}

function validateModelStatusChangedPayload(value: unknown): Result<ModelStatusChangedEvent> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isOneOf(value.status, MODEL_STATUSES)) {
		return invalidPayload('status must be a known model status.');
	}

	if (value.previousStatus !== undefined && !isOneOf(value.previousStatus, MODEL_STATUSES)) {
		return invalidPayload('previousStatus must be a known model status.');
	}

	const payload: ModelStatusChangedEvent = {
		modelId: value.modelId,
		status: value.status,
	};

	if (value.previousStatus !== undefined) {
		payload.previousStatus = value.previousStatus;
	}

	return createSuccessResult(payload);
}

function validateEngineStatusChangedPayload(value: unknown): Result<EngineStatusChangedEvent> {
	if (!isRecord(value)) {
		return invalidPayload('Payload must be an object.');
	}

	if (!isOneOf(value.status, ENGINE_STATUSES)) {
		return invalidPayload('status must be a known engine status.');
	}

	if (!isNonEmptyStringArray(value.loadedModelIds)) {
		return invalidPayload('loadedModelIds must be an array of non-empty strings.');
	}

	const payload: EngineStatusChangedEvent = {
		status: value.status,
		loadedModelIds: value.loadedModelIds,
	};

	return createSuccessResult(payload);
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
			const payload = validateModelIdPayload(value.payload);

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

export function validateEventMessage(value: unknown): Result<ValidatedEventMessage> {
	if (!isRecord(value)) {
		return invalidMessage('Message must be an object.');
	}

	if (!isSupportedProtocolVersion(value.protocolVersion)) {
		return unsupportedProtocolVersion();
	}

	if (!isOneOf(value.type, EVENT_TYPES)) {
		return unknownMessageType();
	}

	if (!isNonEmptyString(value.eventId)) {
		return invalidMessage('eventId must be a non-empty string.');
	}

	if (!isNumber(value.timestamp)) {
		return invalidMessage('timestamp must be a number.');
	}

	switch (value.type) {
		case 'translation.progress': {
			const payload = validateTranslationProgressPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'translation.progress',
				payload: payload.data,
				eventId: value.eventId,
				timestamp: value.timestamp,
			});
		}

		case 'model.download.progress': {
			const payload = validateModelDownloadProgressPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.download.progress',
				payload: payload.data,
				eventId: value.eventId,
				timestamp: value.timestamp,
			});
		}

		case 'model.download.completed': {
			const payload = validateModelDownloadCompletedPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.download.completed',
				payload: payload.data,
				eventId: value.eventId,
				timestamp: value.timestamp,
			});
		}

		case 'model.download.failed': {
			const payload = validateModelDownloadFailedPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.download.failed',
				payload: payload.data,
				eventId: value.eventId,
				timestamp: value.timestamp,
			});
		}

		case 'model.status.changed': {
			const payload = validateModelStatusChangedPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'model.status.changed',
				payload: payload.data,
				eventId: value.eventId,
				timestamp: value.timestamp,
			});
		}

		case 'engine.status.changed': {
			const payload = validateEngineStatusChangedPayload(value.payload);

			if (!payload.success) {
				return payload;
			}

			return createSuccessResult({
				type: 'engine.status.changed',
				payload: payload.data,
				eventId: value.eventId,
				timestamp: value.timestamp,
			});
		}
	}
}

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

function validateZstdPushPayload(value: unknown): Result<ZstdPushPayload> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.decoderId)) {
		return invalidPayload('decoderId must be a non-empty string.');
	}

	// An empty chunk is legal: the download pipeline finalizes the zstd frame with
	// an empty final push (models.md §7.3).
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
