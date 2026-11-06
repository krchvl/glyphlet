import type { ProtocolError } from './errors';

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

export type TranslationStartPayload = {
	tabId: number;
	frameId?: number;
	sourceLanguage: string;
	targetLanguage: string;
	text: string;
	route?: TranslationRoute;
};

export type TranslationResult = {
	translatedText: string;
	sourceLanguage: string;
	targetLanguage: string;
	route: TranslationRoute;
};

export type TranslationCancelPayload = {
	targetRequestId: string;
	reason?: TranslationCancelReason;
};

export type TranslationCancelResult = {
	cancelled: boolean;
};

export type TranslationRestorePayload = {
	tabId: number;
	frameId?: number;
};

export type TranslationRestoreResult = {
	restored: boolean;
};

export type ModelCheckPayload = {
	modelId: string;
};

export type ModelCheckResult = {
	modelId: string;
	available: boolean;
	status: ModelStatus;
};

export type ModelDownloadPayload = {
	modelId: string;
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

export type ModelOperationStatusResult = {
	operationId: string;
	modelId: string;
	status: OperationStatus;
	downloadedBytes: number;
	totalBytes?: number;
	error?: ProtocolError;
};

// Internal infrastructure request: the background service worker has no Worker
// constructor (Chrome MV3), so the decode worker is hosted in the offscreen
// document and compressed pieces are pushed to it over the transport.
export type ZstdPushPayload = {
	decoderId: string;
	chunk: string; // base64: runtime messaging JSON-serializes payloads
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

// Internal engine operations: on Chrome the EngineHost lives in the offscreen document,
// so the background adapter reaches it over the transport (bergamot.md §15.5). Payloads
// stay byte-free — model files are read from the shared IndexedDB inside the engine
// context (bergamot.md §5.1).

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
	'translation.restore',
	'model.check',
	'model.download',
	'model.cancelDownload',
	'model.delete',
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

export type RequestMap = {
	'translation.start': {
		request: TranslationStartPayload;
		response: TranslationResult;
	};

	'translation.cancel': {
		request: TranslationCancelPayload;
		response: TranslationCancelResult;
	};

	'translation.restore': {
		request: TranslationRestorePayload;
		response: TranslationRestoreResult;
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
