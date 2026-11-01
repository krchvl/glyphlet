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

export type ModelFileRecord = {
	role: string;
	byteLength: number;
	sha256: string;
};

export type LoadedModel = {
	modelId: string;
	sourceLanguage: string;
	targetLanguage: string;
	config: string;
	files: ModelFileRecord[];
	translationModel: BergamotTranslationModel;
	alignedMemories: BergamotAlignedMemory[];
	vocabList: BergamotAlignedMemoryList;
	cleanup: {
		modelDeleted: boolean;
		vocabListDeleted: boolean;
		deletedMemories: Set<BergamotAlignedMemory>;
	};
};

export type ModelLoadOutcome = {
	modelId: string;
	reused: boolean;
};

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', bytes);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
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

	async load(payload: WorkerModelLoadPayload): Promise<ModelLoadOutcome> {
		const fileFingerprints = await Promise.all(
			payload.files.map(async (file) => ({
				role: file.role,
				byteLength: file.data.byteLength,
				sha256: await sha256Hex(file.data),
			})),
		);

		const existing = this.#models.get(payload.modelId);
		if (existing) {
			this.#assertSameIdentity(existing, fileFingerprints, payload);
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
				files: fileFingerprints,
				translationModel: model,
				alignedMemories: allocated,
				vocabList,
				cleanup: {
					modelDeleted: false,
					vocabListDeleted: false,
					deletedMemories: new Set(),
				},
			};
			this.#models.set(payload.modelId, loaded);

			return { modelId: payload.modelId, reused: false };
		} catch (error) {
			// Best-effort rollback: release every allocated resource even when a previous
			// delete() failed, and keep the original load error as the primary cause.
			const cleanupFailures: string[] = [];

			try {
				model?.delete();
			} catch (cleanupError) {
				cleanupFailures.push(`model: ${describeError(cleanupError)}`);
			}

			try {
				vocabList?.delete();
			} catch (cleanupError) {
				cleanupFailures.push(`vocab list: ${describeError(cleanupError)}`);
			}

			for (const memory of allocated) {
				try {
					memory.delete();
				} catch (cleanupError) {
					cleanupFailures.push(`buffer: ${describeError(cleanupError)}`);
				}
			}

			const cleanupNote =
				cleanupFailures.length > 0 ? ` (cleanup also failed: ${cleanupFailures.join('; ')})` : '';
			throw createWorkerError(
				'MODEL_LOAD_FAILED',
				`Failed to load model "${payload.modelId}": ${describeError(error)}${cleanupNote}`,
			);
		}
	}

	#assertSameIdentity(
		existing: LoadedModel,
		fileFingerprints: ModelFileRecord[],
		payload: WorkerModelLoadPayload,
	): void {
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

		const requestedConfig = payload.config ?? createModelConfigString();
		if (existing.config !== requestedConfig) {
			throw createWorkerError(
				'INVALID_PAYLOAD',
				`Model "${payload.modelId}" is already loaded with a different configuration.`,
			);
		}

		if (existing.files.length !== fileFingerprints.length) {
			throw createWorkerError(
				'INVALID_PAYLOAD',
				`Model "${payload.modelId}" is already loaded with a different set of model files.`,
			);
		}

		for (const file of fileFingerprints) {
			const loadedFile = existing.files.find((candidate) => candidate.role === file.role);
			if (
				!loadedFile ||
				loadedFile.byteLength !== file.byteLength ||
				loadedFile.sha256 !== file.sha256
			) {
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

	// Releases every resource best-effort. The registry entry is removed only after a fully
	// successful pass; a failed release keeps the entry so a later unload or disposeAll can
	// retry the resources that are still unreleased.
	#release(loaded: LoadedModel): void {
		const failures: string[] = [];

		if (!loaded.cleanup.modelDeleted) {
			try {
				loaded.translationModel.delete();
				loaded.cleanup.modelDeleted = true;
			} catch (error) {
				failures.push(`model: ${describeError(error)}`);
			}
		}

		if (!loaded.cleanup.vocabListDeleted) {
			try {
				loaded.vocabList.delete();
				loaded.cleanup.vocabListDeleted = true;
			} catch (error) {
				failures.push(`vocab list: ${describeError(error)}`);
			}
		}

		for (const memory of loaded.alignedMemories) {
			if (loaded.cleanup.deletedMemories.has(memory)) {
				continue;
			}

			try {
				memory.delete();
				loaded.cleanup.deletedMemories.add(memory);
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

		this.#models.delete(loaded.modelId);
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
}
