import type { ModelFileRole } from '@/shared/engine-contracts';
import { MAX_MODEL_FILE_BYTES, MAX_MODEL_TOTAL_FILES_BYTES } from '@/shared/engine-contracts';
import type { ProtocolError } from '@/shared/messaging';
import { createProtocolError } from '@/shared/messaging';

import { isStorageError } from '@/background/storage/storage-errors';
import { openModelDatabase } from '@/background/storage/model-database';

import { createModelRepository } from './model-repository';

export type EngineModelFile = {
	role: ModelFileRole;
	data: ArrayBuffer;
};

export type EngineModelFileRef = {
	modelId: string;
	revision: string;
};

export type EngineModelFileReader = (ref: EngineModelFileRef) => Promise<EngineModelFile[]>;

export type ModelFileReaderOptions = {
	openDatabase?: () => Promise<IDBDatabase>;
	maxFileBytes?: number;
	maxTotalBytes?: number;
};

// The reader never re-verifies file digests: content integrity is established at install
// time and the storage layer refuses unreadable installations (models.md §8.4). A
// verification failure at read time marks the installation corrupted so that later
// availability checks report it.
export function createModelFileReader(options: ModelFileReaderOptions = {}): EngineModelFileReader {
	const openDatabase = options.openDatabase ?? openModelDatabase;
	const maxFileBytes = options.maxFileBytes ?? MAX_MODEL_FILE_BYTES;
	const maxTotalBytes = options.maxTotalBytes ?? MAX_MODEL_TOTAL_FILES_BYTES;

	return async (ref) => {
		const db = await openDatabase();

		try {
			const repository = createModelRepository(db);
			const contents = await repository.readInstallationFiles(ref);

			if (!contents) {
				throw createNotInstalledError(ref);
			}

			return await convertFiles(contents, ref, maxFileBytes, maxTotalBytes);
		} catch (error) {
			throw await mapReadError(error, ref, db);
		} finally {
			db.close();
		}
	};
}

function convertFiles(
	contents: { fileId: string; role: ModelFileRole; data: Blob }[],
	ref: EngineModelFileRef,
	maxFileBytes: number,
	maxTotalBytes: number,
): Promise<EngineModelFile[]> {
	let totalBytes = 0;

	for (const content of contents) {
		if (content.data.size > maxFileBytes) {
			throw createLoadFailedError(
				`File "${content.fileId}" of model "${ref.modelId}" exceeds the ${maxFileBytes} byte limit.`,
				ref,
				{ reason: 'file-too-large', fileId: content.fileId, sizeBytes: content.data.size },
			);
		}

		totalBytes += content.data.size;
	}

	if (totalBytes > maxTotalBytes) {
		throw createLoadFailedError(
			`The files of model "${ref.modelId}" exceed the ${maxTotalBytes} byte total limit.`,
			ref,
			{ reason: 'total-size-exceeded', sizeBytes: totalBytes },
		);
	}

	return Promise.all(
		contents.map(async (content) => ({
			role: content.role,
			data: await content.data.arrayBuffer(),
		})),
	);
}

async function mapReadError(
	error: unknown,
	ref: EngineModelFileRef,
	db: IDBDatabase,
): Promise<ProtocolError> {
	if (!isStorageError(error)) {
		return isProtocolLoadError(error) ? error : createLoadFailedError(describe(error), ref, {});
	}

	if (error.code === 'verification-failed') {
		await markCorruptedBestEffort(ref, db);

		return createProtocolError(
			'MODEL_VERIFICATION_FAILED',
			`The installation for model "${ref.modelId}" failed verification and cannot be loaded.`,
			{ details: { modelId: ref.modelId, revision: ref.revision }, retryable: false },
		);
	}

	return createLoadFailedError(error.message, ref, { reason: 'storage', storageCode: error.code });
}

async function markCorruptedBestEffort(ref: EngineModelFileRef, db: IDBDatabase): Promise<void> {
	try {
		await createModelRepository(db).markCorrupted(ref);
	} catch {
		// The primary verification failure is reported regardless of whether the
		// installation could be marked corrupted.
	}
}

function isProtocolLoadError(error: unknown): error is ProtocolError {
	return (
		typeof error === 'object' &&
		error !== null &&
		(error as { code?: unknown }).code === 'MODEL_LOAD_FAILED'
	);
}

function createNotInstalledError(ref: EngineModelFileRef): ProtocolError {
	return createLoadFailedError(
		`Model "${ref.modelId}" is not installed at revision "${ref.revision}".`,
		ref,
		{ reason: 'not-installed' },
	);
}

function createLoadFailedError(
	message: string,
	ref: EngineModelFileRef,
	details: Record<string, unknown>,
): ProtocolError {
	return createProtocolError('MODEL_LOAD_FAILED', message, {
		details: { modelId: ref.modelId, revision: ref.revision, ...details },
		retryable: false,
	});
}

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
