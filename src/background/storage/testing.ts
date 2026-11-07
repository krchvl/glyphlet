import type { StorageError, StorageErrorCode } from './storage-errors';

import { expect } from 'vitest';

import { openDatabase } from './model-database';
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

// Simulates the async quota failure of a real browser: the write is issued, then the
// transaction aborts with QuotaExceededError and every write in it is rolled back.
// fake-indexeddb discards the exception passed to abort(), so the instance-level
// _abort hook (which takes an error name) is patched to report the quota failure.
export function withQuotaAbort(db: IDBDatabase, targetStore: string): IDBDatabase {
	return new Proxy(db, {
		get(target, property, receiver) {
			if (property !== 'transaction') {
				return Reflect.get(target, property, receiver);
			}

			return (storeNames: string | string[], mode: IDBTransactionMode) => {
				const tx = target.transaction(storeNames, mode);

				return new Proxy(tx, {
					get(txTarget, txProperty, txReceiver) {
						if (txProperty !== 'objectStore') {
							return Reflect.get(txTarget, txProperty, txReceiver);
						}

						return (name: string) => {
							const store = txTarget.objectStore(name);

							if (name !== targetStore) {
								return store;
							}

							return new Proxy(store, {
								get(storeTarget, storeProperty, storeReceiver) {
									if (storeProperty !== 'put' && storeProperty !== 'add') {
										return Reflect.get(storeTarget, storeProperty, storeReceiver);
									}

									return (...args: Parameters<IDBObjectStore['put']>) => {
										const write =
											storeProperty === 'add'
												? storeTarget.add.bind(storeTarget)
												: storeTarget.put.bind(storeTarget);

										const request = write(...args);

										const internal = txTarget as unknown as {
											_abort: (errorName: string | null) => void;
											abort: () => void;
										};

										const originalAbort = internal._abort.bind(txTarget);

										internal._abort = (errorName) => {
											originalAbort(errorName === null ? 'QuotaExceededError' : errorName);
										};

										internal.abort();

										return request;
									};
								},
							});
						};
					},
				});
			};
		},
	});
}
