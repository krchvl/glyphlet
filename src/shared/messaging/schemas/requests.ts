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
	ENGINE_DISPOSE_REASONS,
	REQUEST_TYPES,
	TRANSLATION_CANCEL_REASONS,
	TRANSLATION_INPUT_FORMATS,
} from '../messages';
import type {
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
	TranslationRestorePayload,
	TranslationStartPayload,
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

	const payload: TranslationStartPayload = {
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		segmentId: value.segmentId,
		format: value.format,
		generation: value.generation,
		text: value.text,
	};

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
