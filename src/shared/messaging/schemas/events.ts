import {
	invalidMessage,
	invalidPayload,
	isNonEmptyString,
	isNonEmptyStringArray,
	isNumber,
	isNonNegativeInteger,
	isOneOf,
	isPercentage,
	isRecord,
	isSafeInteger,
	unknownMessageType,
	unsupportedProtocolVersion,
	validateProtocolError,
} from './common';
import { createSuccessResult, isSupportedProtocolVersion } from '../protocol';
import type { Result } from '../protocol';
import {
	DOWNLOAD_STAGES,
	ENGINE_STATUSES,
	EVENT_TYPES,
	MODEL_STATUSES,
	TRANSLATION_STAGES,
} from '../messages';
import type {
	EngineStatusChangedEvent,
	EventPayload,
	EventType,
	ModelDownloadCompletedEvent,
	ModelDownloadFailedEvent,
	ModelDownloadProgressEvent,
	ModelStatusChangedEvent,
	TranslationProgressEvent,
} from '../messages';
export type ValidatedEventMessage = {
	[T in EventType]: {
		type: T;
		payload: EventPayload<T>;
		eventId: string;
		timestamp: number;
	};
}[EventType];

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
