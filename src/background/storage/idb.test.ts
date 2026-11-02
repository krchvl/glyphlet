import { describe, expect, it } from 'vitest';

import { openDatabase } from './idb';
import { MODEL_DB_VERSION } from './model-database';
import { isStorageError } from './storage-errors';

function openRaw(name: string, version: number): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(name, version);

		request.onsuccess = () => {
			resolve(request.result);
		};

		request.onerror = () => {
			reject(request.error);
		};
	});
}

describe('openDatabase', () => {
	it('rejects on a blocked upgrade, then closes the connection when it still succeeds', async () => {
		const name = 'glyphlet-models-blocked';
		const blocker = await openRaw(name, 1);

		// The raw connection does not close on versionchange, so the v2 open is blocked.
		const blocked = openDatabase(name, 2, (database) => {
			database.createObjectStore('future-store');
		});

		await expect(blocked).rejects.toSatisfy(isStorageError);

		blocker.close();

		// Once the blocker is gone the request still succeeds; the orphaned connection
		// must be closed instead of keeping the database locked.
		const reopened = await openDatabase(name, 2, (database) => {
			database.createObjectStore('future-store');
		});

		expect(reopened.version).toBe(MODEL_DB_VERSION + 1);
		expect(reopened.objectStoreNames).toContain('future-store');

		reopened.close();
	});
});
