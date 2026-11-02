import type { StorageError, StorageErrorCode } from './storage-errors';

import { expect } from 'vitest';

import { openDatabase } from './idb';
import { MODEL_DB_NAME, MODEL_DB_VERSION, upgradeModelDatabase } from './model-database';
import { isStorageError } from './storage-errors';

let nextDatabaseId = 0;

export function createTestModelDatabase(): Promise<IDBDatabase> {
	nextDatabaseId += 1;

	return openDatabase(
		`${MODEL_DB_NAME}-test-${nextDatabaseId}`,
		MODEL_DB_VERSION,
		upgradeModelDatabase,
	);
}

export async function expectStorageError(
	promise: Promise<unknown>,
	code: StorageErrorCode,
): Promise<void> {
	try {
		await promise;

		expect.unreachable(`Expected a storage error with code "${code}".`);
	} catch (error) {
		expect(isStorageError(error)).toBe(true);

		expect((error as StorageError).code).toBe(code);
	}
}
