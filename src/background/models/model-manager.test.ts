import { describe, expect, it, vi } from 'vitest';

import { createModelManager } from './model-manager';
import type { EventPublisher } from './model-manager';
import { createModelRepository } from './persistence/model-repository';
import { createModelUsageCoordinator } from './model-usage-coordinator';
import type { ModelUsageCoordinator } from './model-usage-coordinator';
import type { DownloadFileInput, DownloadManager } from './download/download-manager';
import { createModelCatalog } from '@/models/catalog';
import { createTestCatalogRaw, createTestFileRaw, createTestModelRaw } from '@/models/testing';
import { createProtocolError } from '@/shared/messaging';
import { createOperationRepository } from '@/background/operations/operation.repository';
import type { ModelDownloadOperation } from '@/background/operations/operation.repository';
import { isTerminalOperationStatus } from '@/background/operations/operation.repository';
import {
	openDatabase,
	requestToPromise,
	OPERATION_STORE,
	transactionDone,
} from '@/background/storage/model-database';
import {
	MODEL_DB_VERSION,
	MODEL_INSTALLATION_STORE,
	MODEL_STAGING_CHUNK_STORE,
	upgradeModelDatabase,
} from '@/background/storage/model-database';
import { withQuotaAbort } from '@/background/storage/testing';
import type { EventType } from '@/shared/messaging';

let nextHarnessId = 0;

function fileContent(modelId: string, role: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(`${modelId}:${role}:content`) as Uint8Array<ArrayBuffer>;
}

const contentByFileId = new Map<string, Uint8Array<ArrayBuffer>>();

function buildCatalogEntry(modelId: string) {
	const files = (['model', 'lex', 'vocab'] as const).map((role) => {
		return createTestFileRaw(modelId, role, { sizeBytes: fileContent(modelId, role).length });
	});

	for (const file of files) {
		contentByFileId.set(file.id as string, fileContent(modelId, file.role as string));
	}

	return createTestModelRaw({ id: modelId, files });
}

type DownloadPlan = (
	input: DownloadFileInput,
) => Promise<{ provider: 'mozilla' | 'glyphlet-mirror'; decodedBytes: number }>;

function defaultDownloadPlan(): DownloadPlan {
	return async (input) => {
		const content = contentByFileId.get(input.file.id);

		if (!content) {
			throw new Error(`No test content for file "${input.file.id}".`);
		}

		await input.onDecodedChunk(content);

		return { provider: 'mozilla', decodedBytes: input.file.sizeBytes };
	};
}

function downloadThatHangsAfterFirstFile(): DownloadPlan {
	return async (input) => {
		if (input.file.role === 'model') {
			await input.onDecodedChunk(contentByFileId.get(input.file.id)!);

			return { provider: 'mozilla', decodedBytes: input.file.sizeBytes };
		}

		return hangUntilAborted(input);
	};
}

function downloadThatHangs(): DownloadPlan {
	return (input) => hangUntilAborted(input);
}

function hangUntilAborted(input: DownloadFileInput): Promise<never> {
	const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

	if (input.signal.aborted) {
		return Promise.reject(abortError());
	}

	return new Promise((_, reject) => {
		input.signal.addEventListener('abort', () => reject(abortError()), { once: true });
	});
}

// The download pipeline settles asynchronously after download() has returned the
// acceptance response; tests wait for a terminal record instead of guessing when.
async function waitForTerminalOperation(
	testDb: Awaited<ReturnType<typeof openTestRepositories>>,
	operationId: string,
): Promise<ModelDownloadOperation> {
	for (let attempt = 0; attempt < 400; attempt += 1) {
		const operation = (await testDb.listOperations()).find(
			(record) => record.operationId === operationId,
		);

		if (operation && isTerminalOperationStatus(operation.status)) {
			return operation;
		}

		await new Promise((resolve) => {
			setTimeout(resolve, 5);
		});
	}

	throw new Error(`Operation "${operationId}" did not reach a terminal state.`);
}

function createHarness(options?: {
	modelIds?: string[];
	databaseName?: string;
	downloadFile?: DownloadPlan;
	storageEstimate?: () => Promise<StorageEstimate>;
	wrapDatabase?: (db: IDBDatabase) => IDBDatabase;
	openDatabaseOverride?: (databaseName: string) => Promise<IDBDatabase>;
	onEvent?: (type: EventType, payload: unknown) => Promise<void>;
	usageCoordinator?: ModelUsageCoordinator;
	unloadModel?: (modelId: string) => Promise<void>;
}) {
	const databaseName =
		options?.databaseName ?? `glyphlet-models-manager-test-${(nextHarnessId += 1)}`;
	const modelIds = options?.modelIds ?? ['en-es'];

	const catalogResult = createModelCatalog(
		createTestCatalogRaw({ models: modelIds.map(buildCatalogEntry) }),
	);

	if (!catalogResult.success) {
		throw new Error(`Test catalog is invalid: ${catalogResult.error.message}`);
	}

	const events: { type: EventType; payload: unknown }[] = [];

	const publish: EventPublisher = async (type, payload) => {
		events.push({ type, payload });
		await options?.onEvent?.(type, payload);
	};

	const manager = createModelManager({
		catalog: catalogResult.data,
		openDatabase: async () => {
			if (options?.openDatabaseOverride) {
				return options.openDatabaseOverride(databaseName);
			}

			const db = await openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase);

			return options?.wrapDatabase ? options.wrapDatabase(db) : db;
		},
		createDownloadManager: () =>
			({ downloadFile: options?.downloadFile ?? defaultDownloadPlan() }) satisfies DownloadManager,
		publish,
		storageEstimate: options?.storageEstimate,
		usageCoordinator: options?.usageCoordinator,
		unloadModel: options?.unloadModel,
	});

	return { manager, events, databaseName };
}

async function openTestRepositories(databaseName: string) {
	const db = await openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase);
	const operations = createOperationRepository(db);
	const models = createModelRepository(db);

	return {
		db,
		operations,
		models,
		async listOperations(): Promise<ModelDownloadOperation[]> {
			return operations.listOperations();
		},
		async listStagedChunks(): Promise<unknown[]> {
			const tx = db.transaction(MODEL_STAGING_CHUNK_STORE, 'readonly');

			return requestToPromise<unknown[]>(tx.objectStore(MODEL_STAGING_CHUNK_STORE).getAll());
		},
		async putInstallation(record: unknown): Promise<void> {
			const tx = db.transaction(MODEL_INSTALLATION_STORE, 'readwrite');

			tx.objectStore(MODEL_INSTALLATION_STORE).put(record);

			await transactionDone(tx);
		},
		close(): void {
			db.close();
		},
	};
}

function createInstallingOperation(
	operations: ReturnType<typeof createOperationRepository>,
	operationId: string,
): Promise<void> {
	return (async () => {
		await operations.create({
			operationId,
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 4096,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});
		await operations.update(operationId, { status: 'downloading' });
		await operations.update(operationId, { status: 'verifying' });
		await operations.update(operationId, { status: 'installing' });
	})();
}

describe('createModelManager', () => {
	it('runs the full lifecycle and persists state before the terminal event', async () => {
		const databaseName = `lifecycle-${(nextHarnessId += 1)}`;
		const testDb = await openTestRepositories(databaseName);
		const snapshots: (string | undefined)[] = [];

		const { manager, events } = createHarness({
			databaseName,
			onEvent: async (type, payload) => {
				if (type === 'model.download.completed') {
					const operationId = (payload as { operationId: string }).operationId;
					const operation = (await testDb.listOperations()).find(
						(record) => record.operationId === operationId,
					);

					snapshots.push(operation?.status);
				}
			},
		});

		const accepted = await manager.download('en-es');

		expect(accepted.status).toBe('accepted');
		await waitForTerminalOperation(testDb, accepted.operationId);

		// The terminal event is emitted after the status is persisted; wait for it
		// before asserting what the database looked like at emit time.
		for (let attempt = 0; attempt < 200 && snapshots.length === 0; attempt += 1) {
			await new Promise((resolve) => {
				setTimeout(resolve, 5);
			});
		}
		expect(snapshots).toEqual(['completed']);

		expect(events.map((event) => event.type)).toEqual([
			'model.status.changed',
			'model.download.progress',
			'model.download.progress',
			'model.download.progress',
			'model.download.progress',
			'model.download.progress',
			'model.download.progress',
			'model.download.completed',
			'model.status.changed',
		]);

		const [operation] = await testDb.listOperations();

		const expectedTotalBytes = (['model', 'lex', 'vocab'] as const).reduce(
			(sum, role) => sum + fileContent('en-es', role).length,
			0,
		);

		expect(operation).toMatchObject({
			operationId: accepted.operationId,
			modelId: 'en-es',
			status: 'completed',
			totalBytes: expectedTotalBytes,
		});

		const installation = await testDb.models.getInstallation('en-es');

		expect(installation?.status).toBe('installed');
		expect(installation?.fileReferences.map((file) => file.source)).toEqual([
			'mozilla',
			'mozilla',
			'mozilla',
		]);
		expect(
			await testDb.models.isInstalled({ modelId: 'en-es', revision: installation!.revision }),
		).toBe(true);

		testDb.close();
		void manager;
	});

	it('attaches a second download request to the active operation', async () => {
		let releaseDownload: (() => void) | null = null;
		const gate = new Promise<void>((resolve) => {
			releaseDownload = resolve;
		});

		const { manager } = createHarness({
			downloadFile: async (input) => {
				await gate;

				await input.onDecodedChunk(contentByFileId.get(input.file.id)!);

				return { provider: 'mozilla', decodedBytes: input.file.sizeBytes };
			},
		});

		const first = await manager.download('en-es');
		const second = await manager.download('en-es');

		expect(second.operationId).toBe(first.operationId);

		releaseDownload!();
	});

	it('rejects a download of an already installed model without creating an operation', async () => {
		const databaseName = `already-installed-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName });
		const testDb = await openTestRepositories(databaseName);

		const first = await manager.download('en-es');

		await waitForTerminalOperation(testDb, first.operationId);

		await expect(manager.download('en-es')).rejects.toMatchObject({
			code: 'MODEL_DOWNLOAD_FAILED',
		});

		const operations = await testDb.listOperations();

		expect(operations).toHaveLength(1);
		expect(operations.every((record) => record.status === 'completed')).toBe(true);

		testDb.close();
	});

	it('accounts for the existing installation in the quota preflight', async () => {
		const databaseName = `quota-peak-${(nextHarnessId += 1)}`;
		let used = 0;
		const { manager } = createHarness({
			databaseName,
			storageEstimate: async () => ({ quota: 2000, usage: used }),
		});
		const testDb = await openTestRepositories(databaseName);

		const first = await manager.download('en-es');

		await waitForTerminalOperation(testDb, first.operationId);

		const installation = await testDb.models.getInstallation('en-es');

		// A lost Blob keeps the metadata record (and its byte accounting) while
		// allowing the re-download to reach the preflight: the remaining quota
		// fits the new files alone but not the transient staging-plus-installation peak.
		await testDb.putInstallation({
			modelId: 'en-es',
			revision: installation!.revision,
			installedAt: installation!.installedAt,
			fileReferences: [
				{ fileId: 'a.bin', sha256: 'missing-a', sizeBytes: 40, source: 'mozilla' },
				{ fileId: 'b.bin', sha256: 'missing-b', sizeBytes: 15, source: 'mozilla' },
			],
			status: 'installed',
		});

		used = 2000 - 55 - 55 + 1;

		await expect(manager.download('en-es')).rejects.toMatchObject({
			code: 'MODEL_DOWNLOAD_FAILED',
		});

		expect(await testDb.listOperations()).toHaveLength(1);

		testDb.close();
	});

	it('re-downloads a model whose metadata record lost its files', async () => {
		const databaseName = `stale-installation-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName });
		const testDb = await openTestRepositories(databaseName);

		const first = await manager.download('en-es');

		await waitForTerminalOperation(testDb, first.operationId);

		const installation = await testDb.models.getInstallation('en-es');

		await expect(manager.download('en-es')).rejects.toMatchObject({
			code: 'MODEL_DOWNLOAD_FAILED',
		});

		// Simulate a lost Blob: the installation record survives with file
		// references that no longer resolve in the file store.
		await testDb.putInstallation({
			modelId: 'en-es',
			revision: installation!.revision,
			installedAt: installation!.installedAt,
			fileReferences: [
				{ fileId: 'gone.bin', sha256: 'missing-sha', sizeBytes: 10, source: 'mozilla' },
			],
			status: 'installed',
		});

		const second = await manager.download('en-es');

		expect(second.status).toBe('accepted');

		await waitForTerminalOperation(testDb, second.operationId);

		const operations = await testDb.listOperations();

		expect(operations).toHaveLength(2);
		expect(operations.every((record) => record.status === 'completed')).toBe(true);

		testDb.close();
	});

	it('rejects a download of a model missing from the catalog', async () => {
		const { manager } = createHarness();

		await expect(manager.download('xx-yy')).rejects.toMatchObject({ code: 'MODEL_NOT_FOUND' });
	});

	it('rejects the download before creating an operation when disk space is insufficient', async () => {
		const databaseName = `insufficient-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({
			databaseName,
			storageEstimate: async () => ({ quota: 1024, usage: 1020 }),
		});
		const testDb = await openTestRepositories(databaseName);

		await expect(manager.download('en-es')).rejects.toMatchObject({
			code: 'MODEL_DOWNLOAD_FAILED',
		});

		expect(await testDb.listOperations()).toHaveLength(0);

		testDb.close();
	});

	it('cancels an active download, clears staging and emits no failed event', async () => {
		const databaseName = `cancel-${(nextHarnessId += 1)}`;
		const { manager, events } = createHarness({
			databaseName,
			downloadFile: downloadThatHangsAfterFirstFile(),
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');
		const result = await manager.cancelDownload(accepted.operationId);

		expect(result).toEqual({ cancelled: true });

		const [operation] = await testDb.listOperations();

		expect(operation?.status).toBe('cancelled');
		expect(await testDb.listStagedChunks()).toHaveLength(0);
		expect(events.some((event) => event.type === 'model.download.failed')).toBe(false);
		expect(events.at(-1)?.payload).toMatchObject({
			modelId: 'en-es',
			previousStatus: 'downloading',
			status: 'not_installed',
		});

		testDb.close();
	});

	it('keeps a shared download active until every consumer cancels', async () => {
		const databaseName = `cancel-shared-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({
			databaseName,
			downloadFile: downloadThatHangsAfterFirstFile(),
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es', 'page:1');
		await manager.download('en-es', 'page:2');

		expect(await manager.cancelDownload(accepted.operationId, 'page:1')).toEqual({
			cancelled: false,
		});
		expect((await manager.checkModel('en-es')).status).toBe('downloading');

		expect(await manager.cancelDownload(accepted.operationId, 'page:2')).toEqual({
			cancelled: true,
		});

		testDb.close();
	});

	it('does not cancel a download also requested without a consumer', async () => {
		const databaseName = `cancel-unmanaged-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({
			databaseName,
			downloadFile: downloadThatHangsAfterFirstFile(),
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es', 'page:1');
		await manager.download('en-es');

		expect(await manager.cancelDownload(accepted.operationId, 'page:1')).toEqual({
			cancelled: false,
		});

		testDb.close();
	});

	it('reports cancelled: false for a completed operation and for an unknown one', async () => {
		const databaseName = `cancel-late-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName });
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');

		await waitForTerminalOperation(testDb, accepted.operationId);

		expect(await manager.cancelDownload(accepted.operationId)).toEqual({ cancelled: false });
		expect(await manager.cancelDownload('missing-operation')).toEqual({ cancelled: false });

		testDb.close();
	});

	it('bounds concurrent downloads across models', async () => {
		const startedModels: string[] = [];
		const releaseGates: Array<() => void> = [];

		const { manager } = createHarness({
			modelIds: ['en-es', 'en-de', 'en-fr'],
			downloadFile: (input) => {
				if (input.file.role !== 'model') {
					return Promise.resolve({
						provider: 'mozilla' as const,
						decodedBytes: input.file.sizeBytes,
					});
				}

				startedModels.push(input.file.id);

				return new Promise((resolve) => {
					releaseGates.push(() => {
						resolve({ provider: 'mozilla' as const, decodedBytes: input.file.sizeBytes });
					});
				});
			},
		});

		const downloads = [
			manager.download('en-es'),
			manager.download('en-de'),
			manager.download('en-fr'),
		];

		for (const download of downloads) {
			await download;
		}

		// The first two pipelines occupy the two slots; the third stays queued.
		await vi.waitFor(() => {
			expect(startedModels).toHaveLength(2);
		});

		releaseGates[0]?.();

		await vi.waitFor(() => {
			expect(startedModels).toHaveLength(3);
		});

		for (const gate of releaseGates) {
			gate?.();
		}

		await Promise.all(downloads.map((download) => download.catch(() => undefined)));
	});

	it('reuses both download slots after queued operations have drained', async () => {
		const startedModels: string[] = [];
		const gates: Array<() => void> = [];
		const { manager, databaseName } = createHarness({
			modelIds: ['en-es', 'en-de', 'en-fr', 'en-it', 'en-pt', 'en-nl'],
			downloadFile: async (input) => {
				if (input.file.role === 'model') {
					startedModels.push(input.file.id);
					await new Promise<void>((resolve) => gates.push(resolve));
				}

				return defaultDownloadPlan()(input);
			},
		});
		const testDb = await openTestRepositories(databaseName);
		const firstWave = await Promise.all(
			['en-es', 'en-de', 'en-fr', 'en-it'].map((modelId) => manager.download(modelId)),
		);
		await vi.waitFor(() => expect(startedModels).toHaveLength(2));

		gates[0]!();
		gates[1]!();
		await vi.waitFor(() => expect(startedModels).toHaveLength(4));
		gates[2]!();
		gates[3]!();
		await Promise.all(
			firstWave.map(({ operationId }) => waitForTerminalOperation(testDb, operationId)),
		);
		await vi.waitFor(async () => {
			const checks = await Promise.all(
				['en-es', 'en-de', 'en-fr', 'en-it'].map((modelId) => manager.checkModel(modelId)),
			);
			expect(checks.every(({ available }) => available)).toBe(true);
		});

		await Promise.all(['en-pt', 'en-nl'].map((modelId) => manager.download(modelId)));
		await vi.waitFor(() => expect(startedModels).toHaveLength(6));

		gates[4]!();
		gates[5]!();
		await manager.destroy();
		testDb.close();
	});

	it('refuses deletion while a download is active and allows it afterwards', async () => {
		const databaseName = `delete-active-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName, downloadFile: downloadThatHangs() });
		const testDb = await openTestRepositories(databaseName);

		await manager.download('en-es');

		await expect(manager.deleteModel('en-es')).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
		});

		const [activeOperation] = (await testDb.listOperations()).filter(
			(record) => !isTerminalOperationStatus(record.status),
		);

		expect(activeOperation).toBeDefined();
		expect((await manager.cancelDownload(activeOperation!.operationId)).cancelled).toBe(true);
		expect(await manager.deleteModel('en-es')).toEqual({ modelId: 'en-es', deleted: false });

		testDb.close();
	});

	it('deletes an installed model and reports the status change', async () => {
		const databaseName = `delete-installed-${(nextHarnessId += 1)}`;
		const { manager, events } = createHarness({ databaseName });
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');

		await waitForTerminalOperation(testDb, accepted.operationId);

		const result = await manager.deleteModel('en-es');

		expect(result).toEqual({ modelId: 'en-es', deleted: true });
		expect(await testDb.models.getInstallation('en-es')).toBeNull();
		expect(events.at(-1)?.payload).toMatchObject({
			modelId: 'en-es',
			previousStatus: 'installed',
			status: 'not_installed',
		});

		testDb.close();
	});

	it('unloads the model through the composed hook before deleting the installation', async () => {
		const databaseName = `delete-unload-${(nextHarnessId += 1)}`;
		const unloadCalls: string[] = [];
		const { manager } = createHarness({
			databaseName,
			unloadModel: async (modelId) => {
				unloadCalls.push(modelId);
			},
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');
		await waitForTerminalOperation(testDb, accepted.operationId);

		await manager.deleteModel('en-es');

		expect(unloadCalls).toEqual(['en-es']);
		expect(await testDb.models.getInstallation('en-es')).toBeNull();

		testDb.close();
	});

	it('proceeds with deletion when the engine is not running', async () => {
		const databaseName = `delete-engine-down-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({
			databaseName,
			unloadModel: async () => {
				throw createProtocolError('ENGINE_NOT_READY', 'The engine is not ready.', {
					retryable: true,
				});
			},
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');
		await waitForTerminalOperation(testDb, accepted.operationId);

		await expect(manager.deleteModel('en-es')).resolves.toEqual({
			modelId: 'en-es',
			deleted: true,
		});

		testDb.close();
	});

	it('fails the deletion while the worker still holds the model', async () => {
		const databaseName = `delete-in-use-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({
			databaseName,
			unloadModel: async () => {
				throw createProtocolError('RESOURCE_UNAVAILABLE', 'The model is in use.', {
					retryable: true,
				});
			},
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');
		await waitForTerminalOperation(testDb, accepted.operationId);

		await expect(manager.deleteModel('en-es')).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
		});
		expect(await testDb.models.getInstallation('en-es')).not.toBeNull();

		testDb.close();
	});

	it('drains active usage leases before deleting and blocks new usage while deleting', async () => {
		const databaseName = `delete-drain-${(nextHarnessId += 1)}`;
		const usageCoordinator = createModelUsageCoordinator();
		const { manager } = createHarness({
			databaseName,
			usageCoordinator,
			unloadModel: async () => {},
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');
		await waitForTerminalOperation(testDb, accepted.operationId);

		const lease = await usageCoordinator.acquire(['en-es']);

		let deletionFinished = false;
		const deletion = manager.deleteModel('en-es').then((result) => {
			deletionFinished = result.deleted;
		});

		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(deletionFinished).toBe(false);

		await expect(usageCoordinator.acquire(['en-es'])).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
		});

		lease.release();
		await deletion;
		expect(deletionFinished).toBe(true);
		expect(await testDb.models.getInstallation('en-es')).toBeNull();

		testDb.close();
	});

	it('derives the model status for check requests', async () => {
		const databaseName = `check-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName, downloadFile: downloadThatHangs() });
		const testDb = await openTestRepositories(databaseName);

		expect(await manager.checkModel('en-es')).toEqual({
			modelId: 'en-es',
			available: false,
			status: 'not_installed',
			downloadBytes: 55,
		});

		const accepted = await manager.download('en-es');

		expect(await manager.checkModel('en-es')).toEqual({
			modelId: 'en-es',
			available: false,
			status: 'downloading',
			operationId: accepted.operationId,
			downloadBytes: 55,
		});

		testDb.close();
	});

	it('reports a corrupted installation and a stale revision as unavailable', async () => {
		const databaseName = `check-corrupted-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName });
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');

		await waitForTerminalOperation(testDb, accepted.operationId);

		const installation = await testDb.models.getInstallation('en-es');

		const installedCheck = await manager.checkModel('en-es');

		expect(installedCheck).toEqual({
			modelId: 'en-es',
			available: true,
			status: 'installed',
			installedAt: installation!.installedAt,
			installedBytes: expect.any(Number),
			downloadBytes: 55,
		});
		expect(installedCheck.installedBytes).toBeGreaterThan(0);

		await testDb.models.markCorrupted({
			modelId: 'en-es',
			revision: installation!.revision,
		});
		manager.invalidateCheck('en-es');

		expect(await manager.checkModel('en-es')).toEqual({
			modelId: 'en-es',
			available: false,
			status: 'corrupted',
			downloadBytes: 55,
		});

		await testDb.putInstallation({
			modelId: 'en-es',
			revision: 'stale-revision',
			installedAt: Date.now(),
			fileReferences: [],
			status: 'installed',
		});
		manager.invalidateCheck('en-es');

		expect(await manager.checkModel('en-es')).toEqual({
			modelId: 'en-es',
			available: false,
			status: 'not_installed',
			downloadBytes: 55,
		});

		testDb.close();
	});

	it('serves a repeated availability check from the cache until it is invalidated', async () => {
		const databaseName = `check-cache-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName });
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');

		await waitForTerminalOperation(testDb, accepted.operationId);

		expect(await manager.checkModel('en-es')).toMatchObject({
			available: true,
			status: 'installed',
		});

		await testDb.models.deleteInstallation('en-es');

		expect(await manager.checkModel('en-es')).toMatchObject({
			available: true,
			status: 'installed',
		});

		manager.invalidateCheck('en-es');

		expect(await manager.checkModel('en-es')).toMatchObject({
			available: false,
			status: 'not_installed',
		});

		testDb.close();
	});

	it('returns the persisted operation status and RESOURCE_UNAVAILABLE for unknown ones', async () => {
		const databaseName = `operation-status-${(nextHarnessId += 1)}`;
		const { manager } = createHarness({ databaseName, downloadFile: downloadThatHangs() });
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');
		const status = await manager.getOperationStatus(accepted.operationId);

		expect(status).toMatchObject({
			operationId: accepted.operationId,
			modelId: 'en-es',
			status: 'downloading',
		});

		await expect(manager.getOperationStatus('missing')).rejects.toMatchObject({
			code: 'RESOURCE_UNAVAILABLE',
		});

		testDb.close();
	});

	it('maps a quota failure during staging to a failed operation with details', async () => {
		const databaseName = `quota-${(nextHarnessId += 1)}`;
		const { manager, events } = createHarness({
			databaseName,
			wrapDatabase: (db) => withQuotaAbort(db, MODEL_STAGING_CHUNK_STORE),
		});
		const testDb = await openTestRepositories(databaseName);

		const accepted = await manager.download('en-es');

		const operation = await waitForTerminalOperation(testDb, accepted.operationId);

		expect(operation.status).toBe('failed');
		expect(operation?.error).toMatchObject({
			code: 'MODEL_DOWNLOAD_FAILED',
		});
		expect(
			(operation?.error as { details?: { reason?: string } } | undefined)?.details?.reason,
		).toBe('insufficient-storage');

		const status = await manager.getOperationStatus(accepted.operationId);

		expect(status.status).toBe('failed');
		await vi.waitFor(() => {
			expect(
				events.some(
					(event) =>
						event.type === 'model.status.changed' &&
						(event.payload as { status: string }).status === 'not_installed',
				),
			).toBe(true);
		});
		expect(events.some((event) => event.type === 'model.download.failed')).toBe(true);
		expect(await testDb.listStagedChunks()).toHaveLength(0);

		testDb.close();
	});

	it('recovers unfinished downloads as interrupted and cleans staging data', async () => {
		const databaseName = `recovery-${(nextHarnessId += 1)}`;

		const abandoned = createHarness({
			databaseName,
			downloadFile: downloadThatHangsAfterFirstFile(),
		});

		await abandoned.manager.download('en-es');

		const testDb = await openTestRepositories(databaseName);
		const [abandonedOperation] = await testDb.listOperations();

		expect(abandonedOperation?.status).toBe('downloading');
		expect((await testDb.listStagedChunks()).length).toBeGreaterThan(0);

		const restarted = createHarness({ databaseName });

		const recovered = await restarted.manager.getOperationStatus(abandonedOperation!.operationId);

		expect(recovered.status).toBe('interrupted');
		expect(await testDb.listStagedChunks()).toHaveLength(0);

		testDb.close();
	});

	it('sweeps staging leftovers of terminal operations at startup', async () => {
		const databaseName = `terminal-sweep-${(nextHarnessId += 1)}`;

		const first = createHarness({ databaseName, downloadFile: downloadThatHangsAfterFirstFile() });

		const accepted = await first.manager.download('en-es');

		const testDb = await openTestRepositories(databaseName);
		const [operation] = await testDb.listOperations();

		// Force the operation into a terminal state without its cleanup: the
		// staging chunks model an abort whose repository write failed.
		const tx = testDb.db.transaction([OPERATION_STORE], 'readwrite');
		tx.objectStore(OPERATION_STORE).get(operation!.operationId).onsuccess = (event) => {
			const record = (event.target as IDBRequest<{ status: string }>).result;
			record.status = 'cancelled';
			tx.objectStore(OPERATION_STORE).put(record);
		};
		await transactionDone(tx);

		expect((await testDb.listStagedChunks()).length).toBeGreaterThan(0);

		const restarted = createHarness({ databaseName });

		await restarted.manager.getOperationStatus(operation!.operationId);

		expect(await testDb.listStagedChunks()).toHaveLength(0);

		testDb.close();
		void accepted;
	});

	it('completes an installing operation when the installation already exists', async () => {
		const databaseName = `recovery-installing-${(nextHarnessId += 1)}`;
		const testDb = await openTestRepositories(databaseName);

		await createInstallingOperation(testDb.operations, 'op-installing');

		// A record committed by a previous release, its revision may differ from the
		// current catalog: recovery must still recognize the commit as successful.
		await testDb.putInstallation({
			modelId: 'en-es',
			revision: 'revision-from-an-old-catalog',
			installedAt: Date.now(),
			fileReferences: [],
			status: 'installed',
		});

		const { manager, events } = createHarness({ databaseName });

		expect((await manager.getOperationStatus('op-installing')).status).toBe('completed');
		expect(events.some((event) => event.type === 'model.download.completed')).toBe(true);
		expect(events.at(-1)?.payload).toMatchObject({
			modelId: 'en-es',
			previousStatus: 'downloading',
			status: 'installed',
		});

		testDb.close();
	});

	it('interrupts an installing operation when the installation is missing', async () => {
		const databaseName = `recovery-installing-missing-${(nextHarnessId += 1)}`;
		const testDb = await openTestRepositories(databaseName);

		await createInstallingOperation(testDb.operations, 'op-installing');

		const { manager } = createHarness({ databaseName });

		expect((await manager.getOperationStatus('op-installing')).status).toBe('interrupted');

		testDb.close();
	});

	it('interrupts an accepted operation without a status change event', async () => {
		const databaseName = `recovery-accepted-${(nextHarnessId += 1)}`;
		const testDb = await openTestRepositories(databaseName);

		await testDb.operations.create({
			operationId: 'op-accepted',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		const { manager, events } = createHarness({ databaseName });

		expect((await manager.getOperationStatus('op-accepted')).status).toBe('interrupted');
		expect(events.some((event) => event.type === 'model.status.changed')).toBe(false);

		testDb.close();
	});

	it('recovers after a failed initialization on the next handler call', async () => {
		const databaseName = `init-poison-${(nextHarnessId += 1)}`;
		let openAttempts = 0;

		const { manager, events } = createHarness({
			databaseName,
			openDatabaseOverride: async () => {
				openAttempts += 1;

				if (openAttempts === 1) {
					throw new Error('temporary IndexedDB failure');
				}

				const db = await openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase);

				return db;
			},
		});

		await expect(manager.checkModel('en-es')).rejects.toThrow('temporary IndexedDB failure');
		expect(openAttempts).toBe(1);

		// The second call must retry the initialization instead of replaying the
		// cached failure.
		const check = await manager.checkModel('en-es');

		expect(check).toEqual({
			modelId: 'en-es',
			available: false,
			status: 'not_installed',
			downloadBytes: 55,
		});
		expect(openAttempts).toBe(2);
		void events;
	});

	it('publishes truthful status events when re-downloading a corrupted model', async () => {
		const databaseName = `corrupted-events-${(nextHarnessId += 1)}`;
		const { manager, events } = createHarness({
			databaseName,
			downloadFile: downloadThatHangs(),
		});
		const testDb = await openTestRepositories(databaseName);

		// Seed a corrupted installation for en-es.
		await testDb.operations.create({
			operationId: 'seed-op',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});
		await testDb.putInstallation({
			modelId: 'en-es',
			revision: 'stale-revision',
			installedAt: Date.now(),
			fileReferences: [],
			status: 'corrupted',
		});

		await manager.download('en-es');

		// The pipeline runs asynchronously after the accepted response; wait until
		// the downloading transition has actually been published.
		for (let attempt = 0; attempt < 200; attempt += 1) {
			if (events.some((event) => event.type === 'model.status.changed')) {
				break;
			}

			await new Promise((resolve) => {
				setTimeout(resolve, 5);
			});
		}

		const statusEvents = () =>
			events.filter((event) => event.type === 'model.status.changed') as {
				payload: { previousStatus: string; status: string };
			}[];

		expect(statusEvents().at(0)!.payload).toMatchObject({
			previousStatus: 'corrupted',
			status: 'downloading',
		});

		await manager.cancelDownload(
			(await testDb.listOperations()).find((operation) => operation.status === 'downloading')!
				.operationId,
		);

		expect(statusEvents().at(-1)!.payload).toMatchObject({
			previousStatus: 'downloading',
			status: 'corrupted',
		});

		testDb.close();
	});

	it('restores the actual installation status when an interrupted re-download had one', async () => {
		const databaseName = `recovery-installed-${(nextHarnessId += 1)}`;
		const testDb = await openTestRepositories(databaseName);

		await testDb.operations.create({
			operationId: 'op-redownload',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 1024,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});
		await testDb.operations.update('op-redownload', { status: 'downloading' });
		await testDb.putInstallation({
			modelId: 'en-es',
			revision: 'revision-from-an-old-catalog',
			installedAt: Date.now(),
			fileReferences: [],
			status: 'installed',
		});

		const { manager, events } = createHarness({ databaseName });

		expect((await manager.getOperationStatus('op-redownload')).status).toBe('interrupted');
		expect(events.at(-1)?.payload).toMatchObject({
			modelId: 'en-es',
			previousStatus: 'downloading',
			status: 'installed',
		});

		testDb.close();
	});

	it('restores the corrupted status when an interrupted re-download had a corrupted installation', async () => {
		const databaseName = `recovery-corrupted-${(nextHarnessId += 1)}`;
		const testDb = await openTestRepositories(databaseName);

		await testDb.operations.create({
			operationId: 'op-redownload',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 1024,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});
		await testDb.operations.update('op-redownload', { status: 'downloading' });
		await testDb.putInstallation({
			modelId: 'en-es',
			revision: 'revision-from-an-old-catalog',
			installedAt: Date.now(),
			fileReferences: [],
			status: 'corrupted',
		});

		const { manager, events } = createHarness({ databaseName });

		expect((await manager.getOperationStatus('op-redownload')).status).toBe('interrupted');
		expect(events.at(-1)?.payload).toMatchObject({
			modelId: 'en-es',
			previousStatus: 'downloading',
			status: 'corrupted',
		});

		testDb.close();
	});

	it('destroys active downloads without changing persisted state', async () => {
		const databaseName = `destroy-${(nextHarnessId += 1)}`;
		const { manager, events } = createHarness({
			databaseName,
			downloadFile: downloadThatHangsAfterFirstFile(),
		});
		const testDb = await openTestRepositories(databaseName);

		await manager.download('en-es');

		await manager.destroy();

		const [operation] = await testDb.listOperations();

		expect(operation?.status).toBe('downloading');
		expect(events.at(-1)?.type).toBe('model.download.progress');

		testDb.close();
	});
});
