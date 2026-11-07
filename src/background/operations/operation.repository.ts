import type { ModelStagingChunkRecord } from '@/background/storage/model-database';

import type { ProtocolError } from '@/shared/messaging/protocol';
import type { OperationStatus } from '@/shared/messaging/messages';

import {
	isConstraintError,
	requestToPromise,
	transactionDone,
} from '@/background/storage/model-database';
import { MODEL_STAGING_CHUNK_STORE, OPERATION_STORE } from '@/background/storage/model-database';
import { createStorageError, rethrowWithQuotaCode } from '@/background/storage/storage-errors';

export type ModelDownloadOperation = {
	operationId: string;
	modelId: string;
	status: OperationStatus;
	downloadedBytes: number;
	totalBytes?: number;
	createdAt: number;
	updatedAt: number;
	error?: ProtocolError;
};

export type OperationPatch = {
	status?: OperationStatus;
	downloadedBytes?: number;
	totalBytes?: number;
	error?: ProtocolError;
};

export const UNFINISHED_OPERATION_STATUSES = [
	'accepted',
	'downloading',
	'verifying',
	'installing',
] as const;

export type UnfinishedOperationStatus = (typeof UNFINISHED_OPERATION_STATUSES)[number];

export const TERMINAL_OPERATION_STATUSES = [
	'completed',
	'failed',
	'cancelled',
	'interrupted',
] as const;

export type TerminalOperationStatus = (typeof TERMINAL_OPERATION_STATUSES)[number];

export const OPERATION_TRANSITIONS: Readonly<Record<OperationStatus, readonly OperationStatus[]>> =
	{
		accepted: ['downloading', 'failed', 'cancelled', 'interrupted'],
		downloading: ['verifying', 'failed', 'cancelled', 'interrupted'],
		verifying: ['installing', 'failed', 'cancelled', 'interrupted'],
		installing: ['completed', 'interrupted'],
		completed: [],
		failed: [],
		cancelled: [],
		interrupted: [],
	};

export function canTransitionOperation(from: OperationStatus, to: OperationStatus): boolean {
	return OPERATION_TRANSITIONS[from].includes(to);
}

export function isTerminalOperationStatus(status: OperationStatus): boolean {
	return OPERATION_TRANSITIONS[status].length === 0;
}

export type OperationRepository = {
	create: (operation: ModelDownloadOperation) => Promise<void>;
	get: (operationId: string) => Promise<ModelDownloadOperation | null>;
	update: (operationId: string, patch: OperationPatch) => Promise<ModelDownloadOperation>;
	listUnfinished: () => Promise<ModelDownloadOperation[]>;
	listOperations: () => Promise<ModelDownloadOperation[]>;
	removeTerminalOperations: (options: { olderThanMs: number }) => Promise<number>;
};

function assertNonNegativeSafeInteger(value: number, name: string): void {
	if (!Number.isSafeInteger(value) || value < 0) {
		throw createStorageError(
			'invalid-argument',
			`"${name}" must be a non-negative safe integer; received ${value}.`,
		);
	}
}

export function createOperationRepository(db: IDBDatabase): OperationRepository {
	async function create(operation: ModelDownloadOperation): Promise<void> {
		const tx = db.transaction(OPERATION_STORE, 'readwrite');

		tx.objectStore(OPERATION_STORE).add({ ...operation });

		await transactionDone(tx).catch((error) => {
			if (isConstraintError(error)) {
				throw createStorageError(
					'operation-exists',
					`Operation "${operation.operationId}" already exists.`,
				);
			}

			rethrowWithQuotaCode(error, `Failed to create operation "${operation.operationId}".`);
		});
	}

	async function get(operationId: string): Promise<ModelDownloadOperation | null> {
		const tx = db.transaction(OPERATION_STORE, 'readonly');

		const record = await requestToPromise<ModelDownloadOperation | undefined>(
			tx.objectStore(OPERATION_STORE).get(operationId),
		);

		return record ?? null;
	}

	async function update(
		operationId: string,
		patch: OperationPatch,
	): Promise<ModelDownloadOperation> {
		const tx = db.transaction(OPERATION_STORE, 'readwrite');
		const store = tx.objectStore(OPERATION_STORE);

		const current = await requestToPromise<ModelDownloadOperation | undefined>(
			store.get(operationId),
		);

		if (!current) {
			throw createStorageError('operation-not-found', `Operation "${operationId}" does not exist.`);
		}

		if (isTerminalOperationStatus(current.status)) {
			throw createStorageError(
				'invalid-state-transition',
				`Operation "${operationId}" is "${current.status}" and can no longer be updated.`,
			);
		}

		if (patch.status !== undefined && !canTransitionOperation(current.status, patch.status)) {
			throw createStorageError(
				'invalid-state-transition',
				`Operation "${operationId}" cannot transition from "${current.status}" to "${patch.status}".`,
			);
		}

		if (patch.downloadedBytes !== undefined) {
			assertNonNegativeSafeInteger(patch.downloadedBytes, 'downloadedBytes');

			if (patch.downloadedBytes < current.downloadedBytes) {
				throw createStorageError(
					'invalid-argument',
					`"downloadedBytes" cannot decrease from ${current.downloadedBytes}.`,
				);
			}
		}

		if (patch.totalBytes !== undefined) {
			assertNonNegativeSafeInteger(patch.totalBytes, 'totalBytes');
		}

		const nextTotalBytes = patch.totalBytes ?? current.totalBytes;
		const nextDownloadedBytes = patch.downloadedBytes ?? current.downloadedBytes;

		if (nextTotalBytes !== undefined && nextDownloadedBytes > nextTotalBytes) {
			throw createStorageError(
				'invalid-argument',
				`"downloadedBytes" (${nextDownloadedBytes}) cannot exceed "totalBytes" (${nextTotalBytes}).`,
			);
		}

		const hasChanges =
			patch.status !== undefined ||
			patch.downloadedBytes !== undefined ||
			patch.totalBytes !== undefined ||
			patch.error !== undefined;

		if (!hasChanges) {
			return current;
		}

		const next: ModelDownloadOperation = { ...current, updatedAt: Date.now() };

		if (patch.status !== undefined) {
			next.status = patch.status;
		}

		if (patch.downloadedBytes !== undefined) {
			next.downloadedBytes = patch.downloadedBytes;
		}

		if (patch.totalBytes !== undefined) {
			next.totalBytes = patch.totalBytes;
		}

		if (patch.error !== undefined) {
			next.error = patch.error;
		}

		store.put(next);

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, `Failed to update operation "${operationId}".`);
		});

		return next;
	}

	async function listUnfinished(): Promise<ModelDownloadOperation[]> {
		const tx = db.transaction(OPERATION_STORE, 'readonly');
		const index = tx.objectStore(OPERATION_STORE).index('status');

		const groups = await Promise.all(
			UNFINISHED_OPERATION_STATUSES.map((status) => {
				return requestToPromise<ModelDownloadOperation[]>(index.getAll(status));
			}),
		);

		return groups.flat();
	}

	async function listOperations(): Promise<ModelDownloadOperation[]> {
		const tx = db.transaction(OPERATION_STORE, 'readonly');

		return requestToPromise<ModelDownloadOperation[]>(tx.objectStore(OPERATION_STORE).getAll());
	}

	async function removeTerminalOperations({
		olderThanMs,
	}: {
		olderThanMs: number;
	}): Promise<number> {
		assertNonNegativeSafeInteger(olderThanMs, 'olderThanMs');

		const now = Date.now();
		const tx = db.transaction([OPERATION_STORE, MODEL_STAGING_CHUNK_STORE], 'readwrite');
		const operationsStore = tx.objectStore(OPERATION_STORE);

		const groups = await Promise.all(
			TERMINAL_OPERATION_STATUSES.map((status) => {
				return requestToPromise<ModelDownloadOperation[]>(
					operationsStore.index('status').getAll(status),
				);
			}),
		);

		const stale = groups.flat().filter((operation) => now - operation.updatedAt >= olderThanMs);

		const chunksStore = tx.objectStore(MODEL_STAGING_CHUNK_STORE);
		const chunksIndex = chunksStore.index('operationId');

		for (const operation of stale) {
			operationsStore.delete(operation.operationId);

			const chunks = await requestToPromise<ModelStagingChunkRecord[]>(
				chunksIndex.getAll(operation.operationId),
			);

			for (const chunk of chunks) {
				chunksStore.delete([chunk.operationId, chunk.fileId, chunk.chunkIndex]);
			}
		}

		await transactionDone(tx).catch((error) => {
			rethrowWithQuotaCode(error, 'Failed to remove stale operations.');
		});

		return stale.length;
	}

	return {
		create,
		get,
		update,
		listUnfinished,
		listOperations,
		removeTerminalOperations,
	};
}
