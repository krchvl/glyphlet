import type { EngineDisposeReason, EngineStatus } from '@/shared/messaging/messages';
import type { TranslationCancelReason } from '@/shared/messaging/messages';
import type { ProtocolError } from '@/shared/messaging/errors';
import type { Result } from '@/shared/messaging/protocol';

export const WORKER_REQUEST_TYPES = [
	'init',
	'loadModel',
	'unloadModel',
	'translate',
	'cancel',
	'dispose',
] as const;

export type WorkerRequestType = (typeof WORKER_REQUEST_TYPES)[number];

export const MODEL_FILE_ROLES = ['model', 'lex', 'vocab', 'srcvocab', 'trgvocab'] as const;

export type ModelFileRole = (typeof MODEL_FILE_ROLES)[number];

export const MODEL_FILE_ALIGNMENTS = {
	model: 256,
	lex: 64,
	vocab: 64,
	qualityModel: 64,
	srcvocab: 64,
	trgvocab: 64,
} as const;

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

// Guardrail for a single transferred model file; the authoritative per-model limits belong
// to the model catalog and the future ModelManager.
export const MAX_MODEL_FILE_BYTES = 256 * 1024 * 1024;

// Guardrail for the combined size of all files of one model load; a real model stays well
// below it, so exceeding it indicates a degenerate installation rather than a large model.
export const MAX_MODEL_TOTAL_FILES_BYTES = 512 * 1024 * 1024;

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

export type ModelFilePayload = {
	role: ModelFileRole;
	data: ArrayBuffer;
	alignment: number;
};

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

export type WorkerModelLoadResult = {
	modelId: string;
	reused: boolean;
};

export type WorkerModelUnloadPayload = {
	modelId: string;
};

export type WorkerModelUnloadResult = {
	unloaded: boolean;
};

export type WorkerTranslationOptions = {
	html?: boolean;
	alignment?: boolean;
};

export type WorkerTranslatePayload = {
	modelIds: string[];
	segments: string[];
	options?: WorkerTranslationOptions;
};

export type SentenceRange = {
	begin: number;
	end: number;
};

export type WorkerTranslatedSegment = {
	index: number;
	text: string;
	sentences: Array<{
		source: SentenceRange;
		target: SentenceRange;
	}>;
};

export type WorkerTranslateResult = {
	segments: WorkerTranslatedSegment[];
};

export type WorkerCancelPayload = {
	targetRequestId: string;
	reason?: TranslationCancelReason;
};

export type WorkerCancelResult = {
	cancelled: boolean;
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
