import type { ModelFileRole } from '@/engine/protocol';
import type { ModelDownloadOperation } from '@/background/operations/operation.types';
import type { InstalledModelRef } from '@/models/route-planner';
import type { ModelStatus } from '@/shared/messaging/messages';
import type { DownloadSourceProvider } from '@/models/types';
import type { ModelStagingChunkRecord } from '@/background/storage/model-database';

import { createSha256 } from '@/models/sha256';

import { isConstraintError, requestToPromise, transactionDone } from '@/background/storage/idb';
import {
	MODEL_DB_STORES,
	MODEL_FILE_STORE,
	MODEL_INSTALLATION_STORE,
	MODEL_STAGING_CHUNK_STORE,
	OPERATION_STORE,
} from '@/background/storage/model-database';
import type { StorageError } from '@/background/storage/storage-errors';

import { createStorageError, rethrowWithQuotaCode } from '@/background/storage/storage-errors';

export type InstalledModelStatus = Extract<ModelStatus, 'installed' | 'corrupted'>;

export type ModelFileRecord = {
	sha256: string;
	sizeBytes: number;
	data: Blob;
};

export type InstalledFileReference = {
	fileId: string;
	role: ModelFileRole;
	sha256: string;
	sizeBytes: number;
	source: DownloadSourceProvider;
};

export type ModelInstallationRecord = {
	modelId: string;
	revision: string;
	installedAt: number;
	fileReferences: InstalledFileReference[];
	status: InstalledModelStatus;
};

export type StagedFileSpec = {
	fileId: string;
	role: ModelFileRole;
	sizeBytes: number;
	sha256: string;
	source: DownloadSourceProvider;
};

export type AppendStagingChunkInput = {
	operationId: string;
	revision: string;
	fileId: string;
	chunkIndex: number;
	chunkData: BufferSource | Blob;
};

export type CommitStagingInput = {
	operationId: string;
	revision: string;
	files: StagedFileSpec[];
};

export type InstallationFileContent = {
	fileId: string;
	role: ModelFileRole;
	data: Blob;
};

export type ModelRepository = {
	isInstalled: (ref: InstalledModelRef) => Promise<boolean>;
	getInstallation: (modelId: string) => Promise<ModelInstallationRecord | null>;
	listInstallations: () => Promise<ModelInstallationRecord[]>;
	markCorrupted: (ref: InstalledModelRef) => Promise<boolean>;
	appendStagingChunk: (input: AppendStagingChunkInput) => Promise<void>;
	abortStaging: (operationId: string) => Promise<{ removed: boolean }>;
	resetStagingFile: (operationId: string, fileId: string) => Promise<{ removed: boolean }>;
	commitStaging: (input: CommitStagingInput) => Promise<ModelInstallationRecord>;
	deleteInstallation: (modelId: string) => Promise<{ deleted: boolean }>;
	removeOrphanedFiles: () => Promise<{ removed: number }>;
	readInstallationFiles: (ref: InstalledModelRef) => Promise<InstallationFileContent[] | null>;
};

type VerifiedFile = {
	spec: StagedFileSpec;
	chunks: ModelStagingChunkRecord[];
};

function byteLengthOf(chunkData: BufferSource | Blob): number {
	if (chunkData instanceof Blob) {
		return chunkData.size;
	}

	if (chunkData instanceof ArrayBuffer) {
		return chunkData.byteLength;
	}

	return chunkData.byteLength;
}

async function chunkToBytes(chunkData: BufferSource | Blob): Promise<Uint8Array<ArrayBuffer>> {
	if (chunkData instanceof Blob) {
		return new Uint8Array(await chunkData.arrayBuffer());
	}

	if (chunkData instanceof ArrayBuffer) {
		return new Uint8Array(chunkData);
	}

	const copy = new Uint8Array(chunkData.byteLength);

	copy.set(new Uint8Array(chunkData.buffer, chunkData.byteOffset, chunkData.byteLength));

	return copy;
}

function byChunkIndex(left: ModelStagingChunkRecord, right: ModelStagingChunkRecord): number {
	return left.chunkIndex - right.chunkIndex;
}

function stagedChunkSignature(chunks: ModelStagingChunkRecord[]): string[] {
	return chunks.map((chunk) => {
		return `${chunk.fileId}:${chunk.chunkIndex}:${byteLengthOf(chunk.chunkData)}`;
	});
}

function verifiedChunkSignature(verified: VerifiedFile[]): string[] {
	return verified.flatMap(({ spec, chunks }) => {
		return chunks.map((chunk, index) => {
			return `${spec.fileId}:${index}:${byteLengthOf(chunk.chunkData)}`;
		});
	});
}

function verificationFailure(fileId: string, reason: string, message: string): StorageError {
	return createStorageError('verification-failed', message, { fileId, reason });
}

export function createModelRepository(db: IDBDatabase): ModelRepository {
	async function isInstalled(ref: InstalledModelRef): Promise<boolean> {
		const tx = db.transaction([MODEL_INSTALLATION_STORE, MODEL_FILE_STORE], 'readonly');

		const installation = await requestToPromise<ModelInstallationRecord | undefined>(
			tx.objectStore(MODEL_INSTALLATION_STORE).get(ref.modelId),
		);

		if (
			!installation ||
			installation.revision !== ref.revision ||
			installation.status !== 'installed'
		) {
			return false;
		}

		const filesStore = tx.objectStore(MODEL_FILE_STORE);

		for (const fileReference of installation.fileReferences) {
			const file = await requestToPromise<ModelFileRecord | undefined>(
				filesStore.get(fileReference.sha256),
			);

			if (
				!file ||
				file.sizeBytes !== fileReference.sizeBytes ||
				file.data.size !== fileReference.sizeBytes
			) {
				return false;
			}
		}

		return true;
	}

	async function getInstallation(modelId: string): Promise<ModelInstallationRecord | null> {
		const tx = db.transaction(MODEL_INSTALLATION_STORE, 'readonly');

		const record = await requestToPromise<ModelInstallationRecord | undefined>(
			tx.objectStore(MODEL_INSTALLATION_STORE).get(modelId),
		);

		return record ?? null;
	}

	async function listInstallations(): Promise<ModelInstallationRecord[]> {
		const tx = db.transaction(MODEL_INSTALLATION_STORE, 'readonly');

		return requestToPromise<ModelInstallationRecord[]>(
			tx.objectStore(MODEL_INSTALLATION_STORE).getAll(),
		);
	}

	// Both callers resolve a ref (modelId + revision) so that a concurrent re-installation
	// of the same model can never be corrupted or read as if it were the checked revision.
	async function markCorrupted(ref: InstalledModelRef): Promise<boolean> {
		const tx = db.transaction(MODEL_INSTALLATION_STORE, 'readwrite');
		const store = tx.objectStore(MODEL_INSTALLATION_STORE);

		const installation = await requestToPromise<ModelInstallationRecord | undefined>(
			store.get(ref.modelId),
		);

		if (!installation) {
			return false;
		}

		if (installation.revision !== ref.revision) {
			throw createStorageError(
				'installation-revision-mismatch',
				`Model "${ref.modelId}" is installed at revision "${installation.revision}", not "${ref.revision}".`,
				{ modelId: ref.modelId, installedRevision: installation.revision },
			);
		}

		store.put({ ...installation, status: 'corrupted' } satisfies ModelInstallationRecord);

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, `Failed to mark model "${ref.modelId}" as corrupted.`);
		});

		return true;
	}

	async function appendStagingChunk(input: AppendStagingChunkInput): Promise<void> {
		const { operationId, revision, fileId, chunkIndex, chunkData } = input;

		if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0) {
			throw createStorageError(
				'invalid-argument',
				`"chunkIndex" must be a non-negative integer; received ${chunkIndex}.`,
			);
		}

		const tx = db.transaction([OPERATION_STORE, MODEL_STAGING_CHUNK_STORE], 'readwrite');
		const operationsStore = tx.objectStore(OPERATION_STORE);
		const chunksStore = tx.objectStore(MODEL_STAGING_CHUNK_STORE);

		const operation = await requestToPromise<ModelDownloadOperation | undefined>(
			operationsStore.get(operationId),
		);

		if (!operation || operation.status !== 'downloading') {
			throw createStorageError(
				'staging-not-active',
				`Staging for operation "${operationId}" is not active.`,
			);
		}

		// Every append validates against an existing chunk of the same operation, so all
		// staged chunks already share one revision; checking any single chunk is therefore
		// sufficient and avoids re-reading the whole staging set on every append.
		const existingChunks = await requestToPromise<ModelStagingChunkRecord[]>(
			chunksStore.index('operationId').getAll(operationId, 1),
		);
		const existingChunk = existingChunks.at(0);

		if (existingChunk && existingChunk.revision !== revision) {
			throw createStorageError(
				'staging-revision-mismatch',
				`Operation "${operationId}" already stages revision "${existingChunk.revision}".`,
			);
		}

		chunksStore.add({
			operationId,
			modelId: operation.modelId,
			revision,
			fileId,
			chunkIndex,
			// Normalized to a Blob so that staged data is read back by reference instead of
			// being cloned into the JavaScript heap on every read.
			chunkData: chunkData instanceof Blob ? chunkData : new Blob([chunkData]),
		});

		await transactionDone(tx).catch((error) => {
			if (isConstraintError(error)) {
				throw createStorageError(
					'staging-chunk-exists',
					`Chunk ${chunkIndex} of file "${fileId}" is already staged for operation "${operationId}".`,
				);
			}

			rethrowWithQuotaCode(
				error,
				`Failed to store a staging chunk for operation "${operationId}".`,
			);
		});
	}

	async function abortStaging(operationId: string): Promise<{ removed: boolean }> {
		const tx = db.transaction([OPERATION_STORE, MODEL_STAGING_CHUNK_STORE], 'readwrite');
		const operationsStore = tx.objectStore(OPERATION_STORE);
		const chunksStore = tx.objectStore(MODEL_STAGING_CHUNK_STORE);

		const operation = await requestToPromise<ModelDownloadOperation | undefined>(
			operationsStore.get(operationId),
		);

		if (operation && (operation.status === 'verifying' || operation.status === 'installing')) {
			throw createStorageError(
				'staging-not-active',
				`The commit for operation "${operationId}" is in progress; staging data is locked.`,
			);
		}

		const chunks = await requestToPromise<ModelStagingChunkRecord[]>(
			chunksStore.index('operationId').getAll(operationId),
		);

		for (const chunk of chunks) {
			chunksStore.delete([chunk.operationId, chunk.fileId, chunk.chunkIndex]);
		}

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, `Failed to abort staging for operation "${operationId}".`);
		});

		return { removed: chunks.length > 0 };
	}

	// Used before a download falls back to another source: partial chunks of one file
	// must be dropped so the next attempt can restart the file at chunk index 0, while
	// chunks of already completed files stay untouched.
	async function resetStagingFile(
		operationId: string,
		fileId: string,
	): Promise<{ removed: boolean }> {
		const tx = db.transaction([OPERATION_STORE, MODEL_STAGING_CHUNK_STORE], 'readwrite');
		const operationsStore = tx.objectStore(OPERATION_STORE);
		const chunksStore = tx.objectStore(MODEL_STAGING_CHUNK_STORE);

		const operation = await requestToPromise<ModelDownloadOperation | undefined>(
			operationsStore.get(operationId),
		);

		if (!operation || operation.status !== 'downloading') {
			throw createStorageError(
				'staging-not-active',
				`Staging for operation "${operationId}" is not active.`,
			);
		}

		const chunks = await requestToPromise<ModelStagingChunkRecord[]>(
			chunksStore.index('operationId').getAll(operationId),
		);

		let removed = 0;

		for (const chunk of chunks) {
			if (chunk.fileId !== fileId) {
				continue;
			}

			chunksStore.delete([chunk.operationId, chunk.fileId, chunk.chunkIndex]);
			removed += 1;
		}

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(
				error,
				`Failed to reset staging for file "${fileId}" of operation "${operationId}".`,
			);
		});

		return { removed: removed > 0 };
	}

	async function verifyStaging(
		operationId: string,
		revision: string,
		files: StagedFileSpec[],
	): Promise<VerifiedFile[]> {
		if (files.length === 0) {
			throw createStorageError(
				'invalid-argument',
				`The file set for operation "${operationId}" is empty; a model cannot be installed without files.`,
			);
		}

		const fileIds = new Set<string>();

		for (const spec of files) {
			if (fileIds.has(spec.fileId)) {
				throw createStorageError(
					'invalid-argument',
					`The file set for operation "${operationId}" lists file "${spec.fileId}" more than once.`,
				);
			}

			fileIds.add(spec.fileId);
		}

		const tx = db.transaction([OPERATION_STORE, MODEL_STAGING_CHUNK_STORE], 'readonly');

		const operation = await requestToPromise<ModelDownloadOperation | undefined>(
			tx.objectStore(OPERATION_STORE).get(operationId),
		);

		if (!operation) {
			throw createStorageError('operation-not-found', `Operation "${operationId}" does not exist.`);
		}

		if (operation.status !== 'verifying') {
			throw createStorageError(
				'staging-not-active',
				`Operation "${operationId}" must be in "verifying" to commit; current status is "${operation.status}".`,
			);
		}

		const stagedChunks = await requestToPromise<ModelStagingChunkRecord[]>(
			tx.objectStore(MODEL_STAGING_CHUNK_STORE).index('operationId').getAll(operationId),
		);

		const chunksByFile = new Map<string, ModelStagingChunkRecord[]>();

		for (const chunk of stagedChunks) {
			if (chunk.revision !== revision) {
				throw verificationFailure(
					chunk.fileId,
					'revision-mismatch',
					`Staged file "${chunk.fileId}" belongs to revision "${chunk.revision}".`,
				);
			}

			const group = chunksByFile.get(chunk.fileId) ?? [];
			group.push(chunk);
			chunksByFile.set(chunk.fileId, group);
		}

		const verified: VerifiedFile[] = [];

		for (const spec of files) {
			const fileChunks = (chunksByFile.get(spec.fileId) ?? []).sort(byChunkIndex);

			if (fileChunks.length === 0) {
				throw verificationFailure(
					spec.fileId,
					'missing',
					`File "${spec.fileId}" has no staged chunks.`,
				);
			}

			let expectedIndex = 0;

			for (const chunk of fileChunks) {
				if (chunk.chunkIndex !== expectedIndex) {
					throw verificationFailure(
						spec.fileId,
						'gap',
						`File "${spec.fileId}" is missing chunk index ${expectedIndex}.`,
					);
				}

				expectedIndex += 1;
			}

			// Chunks are hashed one at a time and the bytes are released immediately: staged
			// records keep Blob references, so neither getAll nor the hasher ever holds more
			// than one chunk in the JavaScript heap (models.md §8.3).
			const hasher = createSha256();
			let totalBytes = 0;

			for (const chunk of fileChunks) {
				const bytes = await chunkToBytes(chunk.chunkData);

				hasher.update(bytes);
				totalBytes += bytes.length;
			}

			if (totalBytes !== spec.sizeBytes) {
				throw verificationFailure(
					spec.fileId,
					'size-mismatch',
					`File "${spec.fileId}" is ${totalBytes} bytes; expected ${spec.sizeBytes}.`,
				);
			}

			if (hasher.digestHex() !== spec.sha256) {
				throw verificationFailure(
					spec.fileId,
					'sha256-mismatch',
					`File "${spec.fileId}" failed the SHA-256 check.`,
				);
			}

			verified.push({ spec, chunks: fileChunks });
		}

		const expectedFileIds = new Set(files.map((spec) => spec.fileId));

		for (const fileId of chunksByFile.keys()) {
			if (!expectedFileIds.has(fileId)) {
				throw verificationFailure(
					fileId,
					'unexpected',
					`File "${fileId}" is staged but not part of the expected set.`,
				);
			}
		}

		return verified;
	}

	async function commitStaging(input: CommitStagingInput): Promise<ModelInstallationRecord> {
		const { operationId, revision, files } = input;
		const verified = await verifyStaging(operationId, revision, files);

		const tx = db.transaction([...MODEL_DB_STORES], 'readwrite');
		const operationsStore = tx.objectStore(OPERATION_STORE);
		const filesStore = tx.objectStore(MODEL_FILE_STORE);
		const installationsStore = tx.objectStore(MODEL_INSTALLATION_STORE);
		const chunksStore = tx.objectStore(MODEL_STAGING_CHUNK_STORE);

		const operation = await requestToPromise<ModelDownloadOperation | undefined>(
			operationsStore.get(operationId),
		);

		if (!operation || operation.status !== 'verifying') {
			throw createStorageError(
				'staging-changed',
				`Operation "${operationId}" left the "verifying" state before the commit transaction.`,
			);
		}

		const stagedChunks = await requestToPromise<ModelStagingChunkRecord[]>(
			chunksStore.index('operationId').getAll(operationId),
		);

		const stagedSignature = stagedChunkSignature(stagedChunks).sort();
		const verifiedSignature = verifiedChunkSignature(verified).sort();

		if (stagedSignature.join('|') !== verifiedSignature.join('|')) {
			throw createStorageError(
				'staging-changed',
				`Staging data for operation "${operationId}" changed during verification.`,
			);
		}

		const installations = await requestToPromise<ModelInstallationRecord[]>(
			installationsStore.getAll(),
		);
		const now = Date.now();

		const fileReferences: InstalledFileReference[] = verified.map(({ spec }) => {
			return {
				fileId: spec.fileId,
				role: spec.role,
				sha256: spec.sha256,
				sizeBytes: spec.sizeBytes,
				source: spec.source,
			};
		});

		for (const { spec, chunks } of verified) {
			filesStore.put({
				sha256: spec.sha256,
				sizeBytes: spec.sizeBytes,
				data: new Blob(chunks.map((chunk) => chunk.chunkData)),
			});
		}

		const installation: ModelInstallationRecord = {
			modelId: operation.modelId,
			revision,
			installedAt: now,
			fileReferences,
			status: 'installed',
		};

		installationsStore.put(installation);

		const previous = installations.find((record) => record.modelId === operation.modelId);

		if (previous) {
			const newHashes = new Set(fileReferences.map((ref) => ref.sha256));
			const otherReferences = new Set(
				installations
					.filter((record) => record.modelId !== operation.modelId)
					.flatMap((record) => record.fileReferences.map((ref) => ref.sha256)),
			);

			for (const ref of previous.fileReferences) {
				if (!newHashes.has(ref.sha256) && !otherReferences.has(ref.sha256)) {
					filesStore.delete(ref.sha256);
				}
			}
		}

		for (const chunk of stagedChunks) {
			chunksStore.delete([chunk.operationId, chunk.fileId, chunk.chunkIndex]);
		}

		operationsStore.put({ ...operation, status: 'installing', updatedAt: now });

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(
				error,
				`Failed to commit the installation for operation "${operationId}".`,
			);
		});

		return installation;
	}

	async function deleteInstallation(modelId: string): Promise<{ deleted: boolean }> {
		const tx = db.transaction([MODEL_INSTALLATION_STORE, MODEL_FILE_STORE], 'readwrite');
		const installationsStore = tx.objectStore(MODEL_INSTALLATION_STORE);
		const filesStore = tx.objectStore(MODEL_FILE_STORE);

		const installation = await requestToPromise<ModelInstallationRecord | undefined>(
			installationsStore.get(modelId),
		);

		if (!installation) {
			return { deleted: false };
		}

		installationsStore.delete(modelId);

		const remaining = await requestToPromise<ModelInstallationRecord[]>(
			installationsStore.getAll(),
		);
		const remainingReferences = new Set(
			remaining.flatMap((record) => record.fileReferences.map((ref) => ref.sha256)),
		);

		for (const ref of installation.fileReferences) {
			if (!remainingReferences.has(ref.sha256)) {
				filesStore.delete(ref.sha256);
			}
		}

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, `Failed to delete the installation for model "${modelId}".`);
		});

		return { deleted: true };
	}

	async function removeOrphanedFiles(): Promise<{ removed: number }> {
		const tx = db.transaction([MODEL_FILE_STORE, MODEL_INSTALLATION_STORE], 'readwrite');
		const filesStore = tx.objectStore(MODEL_FILE_STORE);
		const installationsStore = tx.objectStore(MODEL_INSTALLATION_STORE);

		const files = await requestToPromise<ModelFileRecord[]>(filesStore.getAll());
		const installations = await requestToPromise<ModelInstallationRecord[]>(
			installationsStore.getAll(),
		);

		const referenced = new Set(
			installations.flatMap((record) => record.fileReferences.map((ref) => ref.sha256)),
		);

		let removed = 0;

		for (const file of files) {
			if (!referenced.has(file.sha256)) {
				filesStore.delete(file.sha256);
				removed += 1;
			}
		}

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, 'Failed to remove orphaned files.');
		});

		return { removed };
	}

	async function readInstallationFiles(
		ref: InstalledModelRef,
	): Promise<InstallationFileContent[] | null> {
		const tx = db.transaction([MODEL_INSTALLATION_STORE, MODEL_FILE_STORE], 'readonly');

		const installation = await requestToPromise<ModelInstallationRecord | undefined>(
			tx.objectStore(MODEL_INSTALLATION_STORE).get(ref.modelId),
		);

		if (!installation) {
			return null;
		}

		if (installation.revision !== ref.revision) {
			throw createStorageError(
				'installation-revision-mismatch',
				`Model "${ref.modelId}" is installed at revision "${installation.revision}", not "${ref.revision}".`,
				{ modelId: ref.modelId, installedRevision: installation.revision },
			);
		}

		// A corrupted installation must not reach the Bergamot Worker (models.md §8.4);
		// deciding whether to mark the model corrupted is the caller's responsibility.
		if (installation.status !== 'installed') {
			throw createStorageError(
				'verification-failed',
				`The installation for model "${ref.modelId}" is "${installation.status}" and cannot be read.`,
				{ modelId: ref.modelId, reason: 'installation-corrupted' },
			);
		}

		const filesStore = tx.objectStore(MODEL_FILE_STORE);
		const contents: InstallationFileContent[] = [];

		for (const fileReference of installation.fileReferences) {
			const file = await requestToPromise<ModelFileRecord | undefined>(
				filesStore.get(fileReference.sha256),
			);

			if (!file) {
				throw createStorageError(
					'file-missing',
					`File "${fileReference.fileId}" is missing from storage.`,
					{ fileId: fileReference.fileId, sha256: fileReference.sha256 },
				);
			}

			if (
				file.sizeBytes !== fileReference.sizeBytes ||
				file.data.size !== fileReference.sizeBytes
			) {
				throw createStorageError(
					'verification-failed',
					`File "${fileReference.fileId}" is ${file.data.size} bytes; expected ${fileReference.sizeBytes}.`,
					{ fileId: fileReference.fileId, reason: 'size-mismatch' },
				);
			}

			contents.push({ fileId: fileReference.fileId, role: fileReference.role, data: file.data });
		}

		return contents;
	}

	return {
		isInstalled,
		getInstallation,
		listInstallations,
		markCorrupted,
		appendStagingChunk,
		abortStaging,
		resetStagingFile,
		commitStaging,
		deleteInstallation,
		removeOrphanedFiles,
		readInstallationFiles,
	};
}
