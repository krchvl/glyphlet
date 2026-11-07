import { createWorkerError } from './protocol';
import {
	MAX_MODEL_FILE_BYTES,
	MODEL_FILE_ROLES,
	WORKER_ENGINE_CONFIG_LIMITS,
	WORKER_REQUEST_TYPES,
} from './protocol';
import { TRANSLATION_CANCEL_REASONS } from '@/shared/messaging/messages';
import type {
	ModelFilePayload,
	ModelFileRole,
	ResolvedWorkerEngineConfig,
	WorkerCancelPayload,
	WorkerDisposePayload,
	WorkerEngineConfig,
	WorkerInitPayload,
	WorkerModelLoadPayload,
	WorkerModelUnloadPayload,
	WorkerRequest,
	WorkerRequestMap,
	WorkerRequestType,
	WorkerTranslatePayload,
} from './protocol';
import { createErrorResult, createSuccessResult } from '@/shared/messaging/protocol';
import type { Result } from '@/shared/messaging/protocol';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
	return typeof value === 'string';
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isBoolean(value: unknown): value is boolean {
	return typeof value === 'boolean';
}

function isPositiveInteger(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNonEmptyStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function invalidPayload(message: string): Result<never> {
	return createErrorResult(createWorkerError('INVALID_PAYLOAD', message));
}

function isConfigValueWithinLimits(
	field: keyof typeof WORKER_ENGINE_CONFIG_LIMITS,
	value: unknown,
): value is number {
	return isPositiveInteger(value) && value <= WORKER_ENGINE_CONFIG_LIMITS[field];
}

export function validateWorkerEngineConfig(value: unknown): Result<WorkerEngineConfig | undefined> {
	if (value === undefined) {
		return createSuccessResult(undefined);
	}

	if (!isRecord(value)) {
		return invalidPayload('config must be an object.');
	}

	const { queueCapacity, batchSize, maxSegmentsPerRequest, maxTotalTextLength } = value;

	if (queueCapacity !== undefined && !isConfigValueWithinLimits('queueCapacity', queueCapacity)) {
		return invalidPayload(
			`config.queueCapacity must be a positive integer not exceeding ${WORKER_ENGINE_CONFIG_LIMITS.queueCapacity}.`,
		);
	}

	if (batchSize !== undefined && !isConfigValueWithinLimits('batchSize', batchSize)) {
		return invalidPayload(
			`config.batchSize must be a positive integer not exceeding ${WORKER_ENGINE_CONFIG_LIMITS.batchSize}.`,
		);
	}

	if (
		maxSegmentsPerRequest !== undefined &&
		!isConfigValueWithinLimits('maxSegmentsPerRequest', maxSegmentsPerRequest)
	) {
		return invalidPayload(
			`config.maxSegmentsPerRequest must be a positive integer not exceeding ${WORKER_ENGINE_CONFIG_LIMITS.maxSegmentsPerRequest}.`,
		);
	}

	if (
		maxTotalTextLength !== undefined &&
		!isConfigValueWithinLimits('maxTotalTextLength', maxTotalTextLength)
	) {
		return invalidPayload(
			`config.maxTotalTextLength must be a positive integer not exceeding ${WORKER_ENGINE_CONFIG_LIMITS.maxTotalTextLength}.`,
		);
	}

	const config: WorkerEngineConfig = {};
	if (queueCapacity !== undefined) config.queueCapacity = queueCapacity;
	if (batchSize !== undefined) config.batchSize = batchSize;
	if (maxSegmentsPerRequest !== undefined) config.maxSegmentsPerRequest = maxSegmentsPerRequest;
	if (maxTotalTextLength !== undefined) config.maxTotalTextLength = maxTotalTextLength;

	return createSuccessResult(config);
}

function isModelFileRole(value: unknown): value is ModelFileRole {
	return isOneOf(value, MODEL_FILE_ROLES);
}

function validateModelFilePayload(value: unknown): Result<ModelFilePayload> {
	if (!isRecord(value)) {
		return invalidPayload('model file must be an object.');
	}

	if (!isModelFileRole(value['role'])) {
		return invalidPayload(`model file role must be one of: ${MODEL_FILE_ROLES.join(', ')}.`);
	}

	if (!(value['data'] instanceof ArrayBuffer)) {
		return invalidPayload('model file data must be an ArrayBuffer.');
	}

	if (value['data'].byteLength > MAX_MODEL_FILE_BYTES) {
		return invalidPayload(`model file exceeds the limit of ${MAX_MODEL_FILE_BYTES} bytes.`);
	}

	if (!isPositiveInteger(value['alignment'])) {
		return invalidPayload('model file alignment must be a positive integer.');
	}

	return createSuccessResult({
		role: value['role'],
		data: value['data'],
		alignment: value['alignment'],
	});
}

export function validateWorkerModelLoadPayload(value: unknown): Result<WorkerModelLoadPayload> {
	if (!isRecord(value)) {
		return invalidPayload('loadModel payload must be an object.');
	}

	if (!isNonEmptyString(value['modelId'])) {
		return invalidPayload('loadModel payload.modelId must be a non-empty string.');
	}

	if (!isNonEmptyString(value['sourceLanguage'])) {
		return invalidPayload('loadModel payload.sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value['targetLanguage'])) {
		return invalidPayload('loadModel payload.targetLanguage must be a non-empty string.');
	}

	if (!Array.isArray(value['files']) || value['files'].length === 0) {
		return invalidPayload('loadModel payload.files must be a non-empty array.');
	}

	const files: ModelFilePayload[] = [];
	const seenRoles = new Set<ModelFileRole>();
	for (const file of value['files']) {
		const validated = validateModelFilePayload(file);
		if (!validated.success) {
			return validated;
		}

		if (seenRoles.has(validated.data.role)) {
			return invalidPayload(
				`loadModel payload.files contains duplicate role "${validated.data.role}".`,
			);
		}
		seenRoles.add(validated.data.role);
		files.push(validated.data);
	}

	const hasModel = seenRoles.has('model');
	const hasLex = seenRoles.has('lex');
	const hasVocab = seenRoles.has('vocab');
	const hasSrcVocab = seenRoles.has('srcvocab');
	const hasTrgVocab = seenRoles.has('trgvocab');

	const hasValidVocabulary = hasVocab || (hasSrcVocab && hasTrgVocab);
	if (!hasModel || !hasLex || !hasValidVocabulary) {
		return invalidPayload(
			'model files must contain "model" and "lex" roles plus either "vocab" or both "srcvocab" and "trgvocab".',
		);
	}

	const { config } = value;
	if (config !== undefined && !isString(config)) {
		return invalidPayload('loadModel payload.config must be a string.');
	}

	return createSuccessResult({
		modelId: value['modelId'],
		sourceLanguage: value['sourceLanguage'],
		targetLanguage: value['targetLanguage'],
		files,
		config,
	});
}

export function validateWorkerModelUnloadPayload(value: unknown): Result<WorkerModelUnloadPayload> {
	if (!isRecord(value)) {
		return invalidPayload('unloadModel payload must be an object.');
	}

	if (!isNonEmptyString(value['modelId'])) {
		return invalidPayload('unloadModel payload.modelId must be a non-empty string.');
	}

	return createSuccessResult({ modelId: value['modelId'] });
}

export function validateWorkerInitPayload(value: unknown): Result<WorkerInitPayload> {
	if (!isRecord(value)) {
		return invalidPayload('init payload must be an object.');
	}

	const validatedConfig = validateWorkerEngineConfig(value['config']);
	if (!validatedConfig.success) {
		return validatedConfig;
	}

	return createSuccessResult({ config: validatedConfig.data });
}

export function validateWorkerTranslatePayload(
	value: unknown,
	config: ResolvedWorkerEngineConfig,
): Result<WorkerTranslatePayload> {
	if (!isRecord(value)) {
		return invalidPayload('translate payload must be an object.');
	}

	if (!isNonEmptyStringArray(value['modelIds'])) {
		return invalidPayload('translate payload.modelIds must be a non-empty array of strings.');
	}

	if (value['modelIds'].length > 2) {
		return invalidPayload('translate payload.modelIds must contain at most 2 model ids.');
	}

	if (!isNonEmptyStringArray(value['segments'])) {
		return invalidPayload('translate payload.segments must be a non-empty array of strings.');
	}

	if (value['segments'].length > config.maxSegmentsPerRequest) {
		return invalidPayload(
			`translate payload.segments exceeds the limit of ${config.maxSegmentsPerRequest} segments.`,
		);
	}

	const totalLength = (value['segments'] as string[]).reduce(
		(sum, segment) => sum + segment.length,
		0,
	);
	if (totalLength > config.maxTotalTextLength) {
		return invalidPayload(
			`translate payload.segments exceeds the total text limit of ${config.maxTotalTextLength} characters.`,
		);
	}

	const { options } = value;
	if (options !== undefined) {
		if (!isRecord(options)) {
			return invalidPayload('translate payload.options must be an object.');
		}

		const { html, alignment } = options;
		if (html !== undefined && !isBoolean(html)) {
			return invalidPayload('translate payload.options.html must be a boolean.');
		}

		if (alignment !== undefined && !isBoolean(alignment)) {
			return invalidPayload('translate payload.options.alignment must be a boolean.');
		}
	}

	return createSuccessResult({
		modelIds: value['modelIds'],
		segments: value['segments'],
		options: options as WorkerTranslatePayload['options'],
	});
}

export function validateWorkerCancelPayload(value: unknown): Result<WorkerCancelPayload> {
	if (!isRecord(value)) {
		return invalidPayload('cancel payload must be an object.');
	}

	if (!isNonEmptyString(value['targetRequestId'])) {
		return invalidPayload('cancel payload.targetRequestId must be a non-empty string.');
	}

	const { reason } = value;
	if (reason !== undefined && !isOneOf(reason, TRANSLATION_CANCEL_REASONS)) {
		return invalidPayload(
			`cancel payload.reason must be one of: ${TRANSLATION_CANCEL_REASONS.join(', ')}.`,
		);
	}

	return createSuccessResult({
		targetRequestId: value['targetRequestId'],
		reason: reason as WorkerCancelPayload['reason'],
	});
}

export function validateWorkerDisposePayload(value: unknown): Result<WorkerDisposePayload> {
	if (!isRecord(value)) {
		return invalidPayload('dispose payload must be an object.');
	}

	if (!isOneOf(value['reason'], ['idle', 'shutdown', 'reconfiguration'])) {
		return invalidPayload(
			'dispose payload.reason must be one of: idle, shutdown, reconfiguration.',
		);
	}

	return createSuccessResult({ reason: value['reason'] as WorkerDisposePayload['reason'] });
}

export function validateWorkerRequest(
	value: unknown,
	config: ResolvedWorkerEngineConfig,
): Result<WorkerRequest> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value['type']) ||
		!isNonEmptyString(value['requestId'])
	) {
		return createErrorResult(
			createWorkerError(
				'INVALID_MESSAGE',
				'Worker message must be an object with type and requestId.',
			),
		);
	}

	const type = value['type'];
	if (!isOneOf(type, WORKER_REQUEST_TYPES)) {
		return createErrorResult(
			createWorkerError('UNKNOWN_MESSAGE_TYPE', `Unknown worker message type "${type}".`),
		);
	}

	const requestId = value['requestId'];
	const payload = value['payload'];

	switch (type) {
		case 'init': {
			const result = validateWorkerInitPayload(payload);
			return mapValidatedPayload(type, requestId, result);
		}
		case 'loadModel': {
			const result = validateWorkerModelLoadPayload(payload);
			return mapValidatedPayload(type, requestId, result);
		}
		case 'unloadModel': {
			const result = validateWorkerModelUnloadPayload(payload);
			return mapValidatedPayload(type, requestId, result);
		}
		case 'translate': {
			const result = validateWorkerTranslatePayload(payload, config);
			return mapValidatedPayload(type, requestId, result);
		}
		case 'cancel': {
			const result = validateWorkerCancelPayload(payload);
			return mapValidatedPayload(type, requestId, result);
		}
		case 'dispose': {
			const result = validateWorkerDisposePayload(payload);
			return mapValidatedPayload(type, requestId, result);
		}
	}
}

function mapValidatedPayload<T extends WorkerRequestType>(
	type: T,
	requestId: string,
	result: Result<WorkerRequestMap[T]['payload']>,
): Result<WorkerRequest> {
	if (!result.success) {
		return result;
	}

	return createSuccessResult({
		type,
		requestId,
		payload: result.data,
	} as WorkerRequest);
}
