import { createProtocolError } from '@/shared/messaging/protocol';
import type { EngineDisposeReason, EngineStatus } from '@/shared/messaging/messages';
import type { ProtocolError, Result } from '@/shared/messaging/protocol';

import type {
	ModelFilePayload,
	WorkerCancelPayload,
	WorkerCancelResult,
	WorkerModelLoadResult,
	WorkerModelUnloadPayload,
	WorkerModelUnloadResult,
	WorkerTranslatePayload,
	WorkerTranslateResult,
} from '@/shared/engine-contracts';

export {
	MAX_MODEL_FILE_BYTES,
	MAX_MODEL_TOTAL_FILES_BYTES,
	MODEL_FILE_ALIGNMENTS,
	MODEL_FILE_ROLES,
} from '@/shared/engine-contracts';
export type {
	ModelFilePayload,
	ModelFileRole,
	SentenceRange,
	WorkerCancelPayload,
	WorkerCancelResult,
	WorkerModelLoadResult,
	WorkerModelUnloadPayload,
	WorkerModelUnloadResult,
	WorkerTranslatedSegment,
	WorkerTranslationOptions,
	WorkerTranslatePayload,
	WorkerTranslateResult,
} from '@/shared/engine-contracts';

export const WORKER_ERROR_CODES = [
	'INVALID_MESSAGE',
	'UNKNOWN_MESSAGE_TYPE',
	'INVALID_PAYLOAD',
	'REQUEST_CANCELLED',
	'ENGINE_NOT_READY',
	'ENGINE_INITIALIZATION_FAILED',
	'ENGINE_DISPOSED',
	'MODEL_NOT_FOUND',
	'MODEL_LOAD_FAILED',
	'UNSUPPORTED_LANGUAGE_PAIR',
	'TRANSLATION_FAILED',
	'UNSUPPORTED_RUNTIME',
	'QUEUE_FULL',
	'RESOURCE_UNAVAILABLE',
	'INTERNAL_ERROR',
] as const;

export type WorkerErrorCode = (typeof WORKER_ERROR_CODES)[number];

type WorkerErrorOptions = {
	retryable?: boolean;
	details?: unknown;
};

export function createWorkerError(
	code: WorkerErrorCode,
	message: string,
	options: WorkerErrorOptions = {},
): ProtocolError {
	return createProtocolError(code, message, options);
}

export function isProtocolError(value: unknown): value is ProtocolError {
	return (
		typeof value === 'object' &&
		value !== null &&
		'code' in value &&
		'message' in value &&
		typeof (value as ProtocolError).code === 'string' &&
		typeof (value as ProtocolError).message === 'string'
	);
}

export const WORKER_REQUEST_TYPES = [
	'init',
	'loadModel',
	'unloadModel',
	'translate',
	'cancel',
	'dispose',
] as const;

export type WorkerRequestType = (typeof WORKER_REQUEST_TYPES)[number];

export const DEFAULT_WORKER_ENGINE_CONFIG = {
	queueCapacity: 100,
	batchSize: 16,
	maxSegmentsPerRequest: 1000,
	maxTotalTextLength: 1_000_000,
} as const;

// Provisional upper bounds (bergamot.md §3.3): the messages are untrusted input, so the
// caller-provided tuning must not be able to push the worker into unbounded resource use.
export const WORKER_ENGINE_CONFIG_LIMITS = {
	queueCapacity: 1000,
	batchSize: 256,
	maxSegmentsPerRequest: 10_000,
	maxTotalTextLength: 5_000_000,
} as const;

export type WorkerEngineConfig = {
	queueCapacity?: number;
	batchSize?: number;
	maxSegmentsPerRequest?: number;
	maxTotalTextLength?: number;
};

export type ResolvedWorkerEngineConfig = {
	queueCapacity: number;
	batchSize: number;
	maxSegmentsPerRequest: number;
	maxTotalTextLength: number;
};

export function resolveWorkerEngineConfig(config?: WorkerEngineConfig): ResolvedWorkerEngineConfig {
	return {
		queueCapacity: config?.queueCapacity ?? DEFAULT_WORKER_ENGINE_CONFIG.queueCapacity,
		batchSize: config?.batchSize ?? DEFAULT_WORKER_ENGINE_CONFIG.batchSize,
		maxSegmentsPerRequest:
			config?.maxSegmentsPerRequest ?? DEFAULT_WORKER_ENGINE_CONFIG.maxSegmentsPerRequest,
		maxTotalTextLength:
			config?.maxTotalTextLength ?? DEFAULT_WORKER_ENGINE_CONFIG.maxTotalTextLength,
	};
}

export type WorkerInitPayload = {
	config?: WorkerEngineConfig;
};

export type WorkerInitResult = {
	status: Extract<EngineStatus, 'ready'>;
};

export type WorkerModelLoadPayload = {
	modelId: string;
	sourceLanguage: string;
	targetLanguage: string;
	files: ModelFilePayload[];
	config?: string;
};

export type WorkerDisposePayload = {
	reason: EngineDisposeReason;
};

export type WorkerDisposeResult = {
	disposed: boolean;
};

export type WorkerRequestMap = {
	init: { payload: WorkerInitPayload; result: WorkerInitResult };
	loadModel: { payload: WorkerModelLoadPayload; result: WorkerModelLoadResult };
	unloadModel: { payload: WorkerModelUnloadPayload; result: WorkerModelUnloadResult };
	translate: { payload: WorkerTranslatePayload; result: WorkerTranslateResult };
	cancel: { payload: WorkerCancelPayload; result: WorkerCancelResult };
	dispose: { payload: WorkerDisposePayload; result: WorkerDisposeResult };
};

export type WorkerRequest = {
	[T in keyof WorkerRequestMap]: {
		type: T;
		requestId: string;
		payload: WorkerRequestMap[T]['payload'];
	};
}[keyof WorkerRequestMap];

export type WorkerResponse = {
	[T in keyof WorkerRequestMap]: {
		type: 'response';
		requestId: string;
		requestType: T;
		result: Result<WorkerRequestMap[T]['result']>;
	};
}[keyof WorkerRequestMap];

export type WorkerProgressEvent = {
	requestId: string;
	completed: number;
	total: number;
};

export type WorkerStateChangedEvent = {
	state: EngineStatus;
	error?: ProtocolError;
};

export type WorkerEventMap = {
	progress: WorkerProgressEvent;
	stateChanged: WorkerStateChangedEvent;
};

export type WorkerEventType = keyof WorkerEventMap;

export type WorkerEvent = {
	[T in WorkerEventType]: {
		type: 'event';
		event: T;
		payload: WorkerEventMap[T];
	};
}[WorkerEventType];

export type WorkerOutboundMessage = WorkerResponse | WorkerEvent;
