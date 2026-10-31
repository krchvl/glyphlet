import type { ProtocolError } from './errors';
import type { EngineStatus, ModelStatus } from './messages';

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
