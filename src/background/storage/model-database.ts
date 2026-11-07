import { createStorageError } from './storage-errors';

export type DatabaseUpgradeCallback = (
	database: IDBDatabase,
	oldVersion: number,
	transaction: IDBTransaction,
) => void;

export function openDatabase(
	name: string,
	version: number,
	upgrade: DatabaseUpgradeCallback,
): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(name, version);
		let settled = false;

		request.onupgradeneeded = (event) => {
			const transaction = request.transaction;

			if (!transaction) {
				throw createStorageError(
					'storage-unavailable',
					`The upgrade transaction for database "${name}" is unavailable.`,
				);
			}

			upgrade(request.result, event.oldVersion, transaction);
		};

		request.onblocked = () => {
			// "blocked" does not cancel the open request: once the blocking connection
			// closes, this request may still complete with "success". The promise is
			// rejected here, and onsuccess closes the connection so it is not orphaned.
			if (settled) {
				return;
			}

			settled = true;

			reject(
				createStorageError(
					'storage-unavailable',
					`The upgrade of database "${name}" is blocked by another open connection.`,
				),
			);
		};

		request.onsuccess = () => {
			// Yielding the connection on a version change lets a future schema upgrade
			// proceed instead of being blocked by this context.
			request.result.onversionchange = () => {
				request.result.close();
			};

			if (settled) {
				request.result.close();

				return;
			}

			settled = true;

			resolve(request.result);
		};

		request.onerror = () => {
			if (settled) {
				return;
			}

			settled = true;

			reject(
				request.error ??
					createStorageError('storage-unavailable', `Failed to open database "${name}".`),
			);
		};
	});
}

export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => {
			resolve(request.result);
		};

		request.onerror = () => {
			reject(request.error ?? new Error('The IndexedDB request failed.'));
		};
	});
}

export function transactionDone(transaction: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		transaction.oncomplete = () => {
			resolve();
		};

		transaction.onabort = () => {
			reject(transaction.error ?? new Error('The IndexedDB transaction aborted.'));
		};
	});
}

export function isConstraintError(value: unknown): boolean {
	return (
		typeof value === 'object' &&
		value !== null &&
		'name' in value &&
		value.name === 'ConstraintError'
	);
}

export const MODEL_DB_NAME = 'glyphlet-models';
export const MODEL_DB_VERSION = 1;

export const MODEL_FILE_STORE = 'modelFiles';
export const MODEL_INSTALLATION_STORE = 'modelInstallations';
export const MODEL_STAGING_CHUNK_STORE = 'modelStagingChunks';
export const OPERATION_STORE = 'operations';

export const MODEL_DB_STORES = [
	MODEL_FILE_STORE,
	MODEL_INSTALLATION_STORE,
	MODEL_STAGING_CHUNK_STORE,
	OPERATION_STORE,
] as const;

export type ModelStagingChunkRecord = {
	operationId: string;
	modelId: string;
	revision: string;
	fileId: string;
	chunkIndex: number;
	chunkData: Blob;
};

// Sequential versioned migrations: each block upgrades from the previous version, so a
// database at any older version can reach the current one in one upgrade transaction.
export function upgradeModelDatabase(database: IDBDatabase, oldVersion: number): void {
	if (oldVersion < 1) {
		database.createObjectStore(MODEL_FILE_STORE, { keyPath: 'sha256' });
		database.createObjectStore(MODEL_INSTALLATION_STORE, { keyPath: 'modelId' });

		const chunks = database.createObjectStore(MODEL_STAGING_CHUNK_STORE, {
			keyPath: ['operationId', 'fileId', 'chunkIndex'],
		});
		chunks.createIndex('operationId', 'operationId', { unique: false });

		const operations = database.createObjectStore(OPERATION_STORE, { keyPath: 'operationId' });
		operations.createIndex('status', 'status', { unique: false });
	}
}

export function openModelDatabase(): Promise<IDBDatabase> {
	return openDatabase(MODEL_DB_NAME, MODEL_DB_VERSION, upgradeModelDatabase);
}
