import { createWorkerError } from '@/engine/errors';
import { MODEL_FILE_ALIGNMENTS } from '@/engine/protocol';
import type { WorkerModelLoadPayload } from '@/engine/protocol';
import { createModelConfigString } from './bergamot-module';
import type {
	BergamotAlignedMemory,
	BergamotAlignedMemoryList,
	BergamotModule,
	BergamotTranslationModel,
} from './bergamot-module';

export type LoadedModel = {
	modelId: string;
	sourceLanguage: string;
	targetLanguage: string;
	config: string;
	files: Array<{ role: string; byteLength: number }>;
	translationModel: BergamotTranslationModel;
	alignedMemories: BergamotAlignedMemory[];
	vocabList: BergamotAlignedMemoryList;
};

export type ModelLoadOutcome = {
	modelId: string;
	reused: boolean;
};

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export class ModelRegistry {
	#module: BergamotModule;
	#models = new Map<string, LoadedModel>();

	constructor(module: BergamotModule) {
		this.#module = module;
	}

	get size(): number {
		return this.#models.size;
	}

	loadedModelIds(): string[] {
		return [...this.#models.keys()];
	}

	has(modelId: string): boolean {
		return this.#models.has(modelId);
	}

	getTranslationModel(modelId: string): BergamotTranslationModel | undefined {
		return this.#models.get(modelId)?.translationModel;
	}

	load(payload: WorkerModelLoadPayload): ModelLoadOutcome {
		const existing = this.#models.get(payload.modelId);
		if (existing) {
			this.#assertSameIdentity(existing, payload);
			return { modelId: payload.modelId, reused: true };
		}

		const allocated: BergamotAlignedMemory[] = [];
		let vocabList: LoadedModel['vocabList'] | null = null;
		let model: BergamotTranslationModel | null = null;

		try {
			const memoriesByRole = this.#allocateFiles(payload, allocated);

			const modelMemory = this.#requireMemory(memoriesByRole, 'model');
			const shortlistMemory = this.#requireMemory(memoriesByRole, 'lex');

			vocabList = new this.#module.AlignedMemoryList();
			this.#fillVocabList(vocabList, memoriesByRole);

			const config = payload.config ?? createModelConfigString();
			model = new this.#module.TranslationModel(
				payload.sourceLanguage,
				payload.targetLanguage,
				config,
				modelMemory,
				shortlistMemory,
				vocabList,
				memoriesByRole.get('qualityModel') ?? null,
			);

			const loaded: LoadedModel = {
				modelId: payload.modelId,
				sourceLanguage: payload.sourceLanguage,
				targetLanguage: payload.targetLanguage,
				config,
				files: payload.files.map((file) => ({ role: file.role, byteLength: file.data.byteLength })),
				translationModel: model,
				alignedMemories: allocated,
				vocabList,
			};
			this.#models.set(payload.modelId, loaded);

			return { modelId: payload.modelId, reused: false };
		} catch (error) {
			model?.delete();
			vocabList?.delete();
			this.#deleteMemories(allocated);
			throw createWorkerError(
				'MODEL_LOAD_FAILED',
				`Failed to load model "${payload.modelId}": ${describeError(error)}`,
			);
		}
	}

	#assertSameIdentity(existing: LoadedModel, payload: WorkerModelLoadPayload): void {
		const describeModel = `${existing.sourceLanguage}-${existing.targetLanguage}`;

		if (
			existing.sourceLanguage !== payload.sourceLanguage ||
			existing.targetLanguage !== payload.targetLanguage
		) {
			throw createWorkerError(
				'INVALID_PAYLOAD',
				`Model "${payload.modelId}" is already loaded for ${describeModel}, cannot reuse it for ${payload.sourceLanguage}-${payload.targetLanguage}.`,
			);
		}

		const existingConfig = existing.config;
		const requestedConfig = payload.config ?? createModelConfigString();
		if (existingConfig !== requestedConfig) {
			throw createWorkerError(
				'INVALID_PAYLOAD',
				`Model "${payload.modelId}" is already loaded with a different configuration.`,
			);
		}

		if (existing.files.length !== payload.files.length) {
			throw createWorkerError(
				'INVALID_PAYLOAD',
				`Model "${payload.modelId}" is already loaded with a different set of model files.`,
			);
		}

		for (const file of payload.files) {
			const loadedFile = existing.files.find((candidate) => candidate.role === file.role);
			if (!loadedFile || loadedFile.byteLength !== file.data.byteLength) {
				throw createWorkerError(
					'INVALID_PAYLOAD',
					`Model "${payload.modelId}" is already loaded with different "${file.role}" file contents.`,
				);
			}
		}
	}

	unload(modelId: string): boolean {
		const loaded = this.#models.get(modelId);
		if (!loaded) {
			return false;
		}

		this.#release(loaded);
		return true;
	}

	disposeAll(): void {
		const failures: string[] = [];
		for (const loaded of [...this.#models.values()]) {
			try {
				this.#release(loaded);
			} catch (error) {
				failures.push(`"${loaded.modelId}": ${describeError(error)}`);
			}
		}

		if (failures.length > 0) {
			throw createWorkerError(
				'INTERNAL_ERROR',
				`Model cleanup failed for ${failures.length} model(s): ${failures.join('; ')}.`,
			);
		}
	}

	#release(loaded: LoadedModel): void {
		this.#models.delete(loaded.modelId);

		// Best-effort release: a failing delete() must not prevent the remaining
		// resources from being released.
		const failures: string[] = [];

		try {
			loaded.translationModel.delete();
		} catch (error) {
			failures.push(`model: ${describeError(error)}`);
		}

		try {
			loaded.vocabList.delete();
		} catch (error) {
			failures.push(`vocab list: ${describeError(error)}`);
		}

		for (const memory of loaded.alignedMemories) {
			try {
				memory.delete();
			} catch (error) {
				failures.push(`buffer: ${describeError(error)}`);
			}
		}

		if (failures.length > 0) {
			throw createWorkerError(
				'INTERNAL_ERROR',
				`Incomplete cleanup of model "${loaded.modelId}": ${failures.join('; ')}.`,
			);
		}
	}

	#allocateFiles(
		payload: WorkerModelLoadPayload,
		allocated: BergamotAlignedMemory[],
	): Map<string, BergamotAlignedMemory> {
		const memoriesByRole = new Map<string, BergamotAlignedMemory>();

		for (const file of payload.files) {
			const expectedAlignment = MODEL_FILE_ALIGNMENTS[file.role];
			if (expectedAlignment !== undefined && file.alignment !== expectedAlignment) {
				throw new Error(
					`File role "${file.role}" requires alignment ${expectedAlignment}, got ${file.alignment}.`,
				);
			}

			const memory = new this.#module.AlignedMemory(file.data.byteLength, file.alignment);
			allocated.push(memory);
			memory.getByteArrayView().set(new Uint8Array(file.data));
			memoriesByRole.set(file.role, memory);
		}

		return memoriesByRole;
	}

	#requireMemory(
		memoriesByRole: Map<string, BergamotAlignedMemory>,
		role: string,
	): BergamotAlignedMemory {
		const memory = memoriesByRole.get(role);
		if (!memory) {
			throw new Error(`Required model file role "${role}" is missing.`);
		}

		return memory;
	}

	#fillVocabList(
		vocabList: BergamotAlignedMemoryList,
		memoriesByRole: Map<string, BergamotAlignedMemory>,
	): void {
		const sharedVocab = memoriesByRole.get('vocab');
		if (sharedVocab) {
			vocabList.push_back(sharedVocab);
			return;
		}

		const sourceVocab = memoriesByRole.get('srcvocab');
		const targetVocab = memoriesByRole.get('trgvocab');
		if (sourceVocab && targetVocab) {
			vocabList.push_back(sourceVocab);
			vocabList.push_back(targetVocab);
			return;
		}

		throw new Error('Vocabulary files are missing.');
	}

	#deleteMemories(memories: BergamotAlignedMemory[]): void {
		for (const memory of memories) {
			memory.delete();
		}
	}
}
