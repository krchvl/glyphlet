import { openDatabase } from './idb';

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

// chunkData is always normalized to a Blob before staging: IndexedDB hands Blob fields
// back as cheap references, so reading staged chunks never materializes the bytes in the
// JavaScript heap.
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
