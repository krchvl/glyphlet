import type { ModelDownloadOperation } from './operation.repository';
import type { StorageErrorCode } from '@/background/storage/storage-errors';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createOperationRepository } from './operation.repository';
import { OPERATION_TRANSITIONS, TERMINAL_OPERATION_STATUSES } from './operation.repository';
import { isStorageError } from '@/background/storage/storage-errors';
import {
	MODEL_DB_NAME,
	MODEL_DB_VERSION,
	MODEL_STAGING_CHUNK_STORE,
	OPERATION_STORE,
	upgradeModelDatabase,
} from '@/background/storage/model-database';
import {
	createTestModelDatabase,
	expectStorageError,
	withQuotaAbort,
} from '@/background/storage/testing';
import { openDatabase } from '@/background/storage/model-database';

const OPERATION_STATUSES = Object.keys(
	OPERATION_TRANSITIONS,
) as (keyof typeof OPERATION_TRANSITIONS)[];

describe('operationRepository', () => {
	let db: IDBDatabase;

	beforeEach(async () => {
		db = await createTestModelDatabase();
	});

	afterEach(() => {
		db.close();
	});

	function buildRecord(overrides: Partial<ModelDownloadOperation> = {}): ModelDownloadOperation {
		const now = Date.now();

		return {
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: now,
			updatedAt: now,
			...overrides,
		};
	}

	it('persists and reads back a record', async () => {
		const repository = createOperationRepository(db);
		const record = buildRecord({ totalBytes: 1024 });

		await repository.create(record);

		expect(await repository.get('op-1')).toEqual(record);
	});

	it('returns null for an unknown operation', async () => {
		const repository = createOperationRepository(db);

		expect(await repository.get('missing')).toBeNull();
	});

	it('rejects a duplicate operationId', async () => {
		const repository = createOperationRepository(db);

		await repository.create(buildRecord());

		await expectStorageError(repository.create(buildRecord()), 'operation-exists');
	});

	it('applies a patch and bumps updatedAt', async () => {
		const repository = createOperationRepository(db);
		const createdAt = Date.now() - 1000;

		await repository.create(buildRecord({ createdAt, updatedAt: createdAt }));

		const updated = await repository.update('op-1', {
			status: 'downloading',
			downloadedBytes: 512,
			totalBytes: 1024,
		});

		expect(updated.status).toBe('downloading');
		expect(updated.downloadedBytes).toBe(512);
		expect(updated.totalBytes).toBe(1024);
		expect(updated.updatedAt).toBeGreaterThan(createdAt);

		expect(await repository.get('op-1')).toEqual(updated);
	});

	it('treats an empty patch as a no-op without touching the record', async () => {
		const repository = createOperationRepository(db);
		const updatedAt = Date.now() - 1000;

		await repository.create(buildRecord({ updatedAt }));

		const updated = await repository.update('op-1', {});

		expect(updated.updatedAt).toBe(updatedAt);

		expect((await repository.get('op-1'))?.updatedAt).toBe(updatedAt);
	});

	it.each([
		['negative downloadedBytes', { downloadedBytes: -1 }],
		['non-finite downloadedBytes', { downloadedBytes: Number.NaN }],
		['fractional downloadedBytes', { downloadedBytes: 0.5 }],
		['unsafe downloadedBytes', { downloadedBytes: Number.MAX_SAFE_INTEGER + 1 }],
		['decreasing downloadedBytes', { downloadedBytes: 0 }],
		['downloadedBytes beyond totalBytes', { downloadedBytes: 2048 }],
		['negative totalBytes', { totalBytes: -5 }],
		['non-finite totalBytes', { totalBytes: Number.POSITIVE_INFINITY }],
		['fractional totalBytes', { totalBytes: 10.25 }],
		['unsafe totalBytes', { totalBytes: Number.MAX_SAFE_INTEGER + 1 }],
	])('rejects a patch with %s', async (_label, patch) => {
		const repository = createOperationRepository(db);

		await repository.create(
			buildRecord({ status: 'downloading', downloadedBytes: 512, totalBytes: 1024 }),
		);

		await expectStorageError(repository.update('op-1', patch), 'invalid-argument');
	});

	it.each(TERMINAL_OPERATION_STATUSES)(
		'keeps the whole record of a "%s" operation immutable',
		async (status) => {
			const repository = createOperationRepository(db);

			await repository.create(buildRecord({ operationId: `op-${status}`, status }));

			await expectStorageError(
				repository.update(`op-${status}`, { downloadedBytes: 100 }),
				'invalid-state-transition',
			);

			await expectStorageError(
				repository.update(`op-${status}`, {
					error: { code: 'MODEL_DOWNLOAD_FAILED', message: 'x', retryable: false },
				}),
				'invalid-state-transition',
			);
		},
	);

	it('rejects an update for an unknown operation', async () => {
		const repository = createOperationRepository(db);

		await expectStorageError(
			repository.update('missing', { status: 'downloading' }),
			'operation-not-found',
		);
	});

	it.each(OPERATION_STATUSES)(
		'allows transitions from "%s" only into documented statuses',
		async (from) => {
			const repository = createOperationRepository(db);
			const allowed = new Set(OPERATION_TRANSITIONS[from]);

			for (const to of OPERATION_STATUSES) {
				const operationId = `${from}-to-${to}`;

				await repository.create(buildRecord({ operationId, status: from }));

				if (allowed.has(to)) {
					const updated = await repository.update(operationId, { status: to });

					expect(updated.status).toBe(to);
				} else {
					await expectStorageError(
						repository.update(operationId, { status: to }),
						'invalid-state-transition',
					);
				}
			}
		},
	);

	it('keeps terminal operations immutable including cancellation', async () => {
		const repository = createOperationRepository(db);

		await repository.create(buildRecord({ operationId: 'op-done', status: 'completed' }));

		await expectStorageError(
			repository.update('op-done', { status: 'cancelled' }),
			'invalid-state-transition',
		);
	});

	it('lists unfinished operations only', async () => {
		const repository = createOperationRepository(db);

		await repository.create(buildRecord({ operationId: 'op-accepted' }));
		await repository.create(buildRecord({ operationId: 'op-downloading', status: 'downloading' }));
		await repository.create(buildRecord({ operationId: 'op-verifying', status: 'verifying' }));
		await repository.create(buildRecord({ operationId: 'op-installing', status: 'installing' }));
		await repository.create(buildRecord({ operationId: 'op-completed', status: 'completed' }));
		await repository.create(buildRecord({ operationId: 'op-cancelled', status: 'cancelled' }));

		const ids = (await repository.listUnfinished()).map((operation) => operation.operationId);

		expect(ids).toEqual(['op-accepted', 'op-downloading', 'op-verifying', 'op-installing']);
	});

	it('lists all operations', async () => {
		const repository = createOperationRepository(db);

		await repository.create(buildRecord({ operationId: 'op-1' }));
		await repository.create(buildRecord({ operationId: 'op-2', status: 'completed' }));

		expect((await repository.listOperations()).map((operation) => operation.operationId)).toEqual([
			'op-1',
			'op-2',
		]);
	});

	it('removes stale terminal operations by updatedAt and cascades staging chunks', async () => {
		const repository = createOperationRepository(db);
		const old = Date.now() - 10_000;

		await repository.create(
			buildRecord({ operationId: 'stale-completed', status: 'completed', updatedAt: old }),
		);
		await repository.create(
			buildRecord({ operationId: 'stale-failed', status: 'failed', updatedAt: old }),
		);
		await repository.create(buildRecord({ operationId: 'fresh-cancelled', status: 'cancelled' }));
		await repository.create(
			buildRecord({ operationId: 'stale-unfinished', status: 'downloading', updatedAt: old }),
		);

		const chunkTx = db.transaction(MODEL_STAGING_CHUNK_STORE, 'readwrite');
		chunkTx.objectStore(MODEL_STAGING_CHUNK_STORE).put({
			operationId: 'stale-completed',
			modelId: 'en-es',
			revision: 'rev',
			fileId: 'model',
			chunkIndex: 0,
			chunkData: new Uint8Array([1]),
		});
		await new Promise<void>((resolve, reject) => {
			chunkTx.oncomplete = () => resolve();
			chunkTx.onabort = () => reject(chunkTx.error);
		});

		const removed = await repository.removeTerminalOperations({ olderThanMs: 1000 });

		expect(removed).toBe(2);
		expect(await repository.get('stale-completed')).toBeNull();
		expect(await repository.get('stale-failed')).toBeNull();
		expect((await repository.get('fresh-cancelled'))?.status).toBe('cancelled');
		expect((await repository.get('stale-unfinished'))?.status).toBe('downloading');

		const checkTx = db.transaction(MODEL_STAGING_CHUNK_STORE, 'readonly');
		const chunks = await new Promise<unknown[]>((resolve, reject) => {
			const request = checkTx.objectStore(MODEL_STAGING_CHUNK_STORE).getAll();
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});

		expect(chunks).toEqual([]);
	});

	it('keeps operations after the connection is closed and reopened', async () => {
		const name = `${MODEL_DB_NAME}-reopen`;
		const first = await openDatabase(name, MODEL_DB_VERSION, upgradeModelDatabase);
		const firstRepository = createOperationRepository(first);

		await firstRepository.create(buildRecord({ operationId: 'op-survives' }));

		first.close();

		const second = await openDatabase(name, MODEL_DB_VERSION, upgradeModelDatabase);
		const secondRepository = createOperationRepository(second);

		expect((await secondRepository.get('op-survives'))?.status).toBe('accepted');

		const interrupted = await secondRepository.update('op-survives', { status: 'interrupted' });

		expect(interrupted.status).toBe('interrupted');

		second.close();
	});

	it('rejects a non-finite or negative retention period', async () => {
		const repository = createOperationRepository(db);

		await repository.create(buildRecord({ operationId: 'op-keep', status: 'completed' }));

		await expectStorageError(
			repository.removeTerminalOperations({ olderThanMs: -1 }),
			'invalid-argument',
		);

		await expectStorageError(
			repository.removeTerminalOperations({ olderThanMs: Number.NaN }),
			'invalid-argument',
		);

		await expectStorageError(
			repository.removeTerminalOperations({ olderThanMs: 0.5 }),
			'invalid-argument',
		);

		expect((await repository.get('op-keep'))?.status).toBe('completed');
	});

	it('removes every terminal operation when the retention period is zero', async () => {
		const repository = createOperationRepository(db);

		await repository.create(buildRecord({ operationId: 'op-1', status: 'completed' }));
		await repository.create(buildRecord({ operationId: 'op-2', status: 'interrupted' }));
		await repository.create(buildRecord({ operationId: 'op-3' }));

		expect(await repository.removeTerminalOperations({ olderThanMs: 0 })).toBe(2);
		expect(await repository.get('op-1')).toBeNull();
		expect(await repository.get('op-2')).toBeNull();
		expect((await repository.get('op-3'))?.status).toBe('accepted');
	});

	it('maps a quota failure in create to quota-exceeded', async () => {
		const repository = createOperationRepository(db);
		const failing = createOperationRepository(withQuotaAbort(db, OPERATION_STORE));

		await expectStorageError(failing.create(buildRecord()), 'quota-exceeded');

		expect(await repository.get('op-1')).toBeNull();
	});

	it('reports storage errors through the shared guard', async () => {
		const repository = createOperationRepository(db);

		try {
			await repository.get('missing');
		} catch {
			expect.unreachable('get() must not throw for a missing record.');
		}

		let thrown: unknown = null;

		try {
			await repository.update('missing', {});
		} catch (error) {
			thrown = error;
		}

		expect(thrown).not.toBeNull();
		expect(isStorageError(thrown)).toBe(true);
		expect((thrown as { code: StorageErrorCode }).code).toBe('operation-not-found');
	});
});
