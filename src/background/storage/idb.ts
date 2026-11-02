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
			// Another connection holds the database open at an older version; without
			// closing it the upgrade cannot proceed and the open request would stay
			// pending forever.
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

			resolve(request.result);
		};

		request.onerror = () => {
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
