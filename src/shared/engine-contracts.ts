// Serializable contracts shared between the messaging layer and the engine worker
// protocol. This module is a dependency leaf: it must not import from
// `@/shared/messaging` or `@/engine`, because both directions depend on it.

export const TRANSLATION_CANCEL_REASONS = ['user', 'navigation', 'superseded'] as const;

export type TranslationCancelReason = (typeof TRANSLATION_CANCEL_REASONS)[number];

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

// Guardrail for a single transferred model file; the authoritative per-model limits belong
// to the model catalog and the model storage layer.
export const MAX_MODEL_FILE_BYTES = 256 * 1024 * 1024;

// Guardrail for the combined size of all files of one model load; a real model stays well
// below it, so exceeding it indicates a degenerate installation rather than a large model.
export const MAX_MODEL_TOTAL_FILES_BYTES = 512 * 1024 * 1024;

export type ModelFilePayload = {
	role: ModelFileRole;
	data: ArrayBuffer;
	alignment: number;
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
