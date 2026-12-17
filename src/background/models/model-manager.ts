import type { ModelCatalogApi } from '@/models/catalog';
import type { ModelCatalogEntry } from '@/models/types';
import type { EventType, EventPayload, ModelStatus, OperationStatus } from '@/shared/messaging';
import { createProtocolError, generateIdentifier } from '@/shared/messaging';
import type { ProtocolError } from '@/shared/messaging';
import { isProtocolError } from '@/shared/messaging/protocol';

import { createOperationRepository } from '@/background/operations/operation.repository';
import type { ModelDownloadOperation } from '@/background/operations/operation.repository';
import { isTerminalOperationStatus } from '@/background/operations/operation.repository';
import type { OperationRepository } from '@/background/operations/operation.repository';
import { isStorageError } from '@/background/storage/storage-errors';

import { createModelRepository } from './persistence/model-repository';
import type { ModelRepository, StagedFileSpec } from './persistence/model-repository';
import type { ModelUsageCoordinator } from './model-usage-coordinator';
import { isAbortError } from './download/download-manager';
import type {
	DownloadManager,
	DownloadAttemptFailure,
	DownloadFileInput,
} from './download/download-manager';
import { isDownloadAttemptFailure } from './download/download-manager';

const TERMINAL_OPERATION_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

async function getStorageEstimate(): Promise<StorageEstimate> {
	return navigator.storage.estimate();
}

export type EventPublisher = <T extends EventType>(
	type: T,
	payload: EventPayload<T>,
) => Promise<void>;

export type ModelManagerOptions = {
	catalog: ModelCatalogApi;
	openDatabase: () => Promise<IDBDatabase>;
	createDownloadManager: () => DownloadManager;
	publish: EventPublisher;
	storageEstimate?: () => Promise<StorageEstimate>;
	usageCoordinator?: ModelUsageCoordinator;
	unloadModel?: (modelId: string) => Promise<void>;
};

export type ModelManager = {
	download: (
		modelId: string,
		consumerId?: string,
	) => Promise<{ operationId: string; status: 'accepted' }>;
	cancelDownload: (operationId: string, consumerId?: string) => Promise<{ cancelled: boolean }>;
	deleteModel: (modelId: string) => Promise<{ modelId: string; deleted: boolean }>;
	checkModel: (modelId: string) => Promise<{
		modelId: string;
		available: boolean;
		status: ModelStatus;
		operationId?: string;
		installedAt?: number;
		installedBytes?: number;
		downloadBytes?: number;
	}>;
	// Drops a cached availability answer: a load that failed on verification has
	// to be visible to the next check even though no download or deletion ran.
	invalidateCheck: (modelId: string) => void;
	getOperationStatus: (operationId: string) => Promise<{
		operationId: string;
		modelId: string;
		status: OperationStatus;
		downloadedBytes: number;
		totalBytes?: number;
		error?: ProtocolError;
	}>;
	destroy: () => Promise<void>;
};

type ActiveDownload = {
	operationId: string;
	controller: AbortController;
	pipeline: Promise<void>;
	consumers: Set<string>;
	unmanaged: boolean;
};

function modelNotFound(modelId: string): ProtocolError {
	return createProtocolError('MODEL_NOT_FOUND', `Model "${modelId}" is not in the catalog.`, {
		details: { modelId },
		retryable: false,
	});
}

function downloadFailed(message: string, details: unknown, retryable = false): ProtocolError {
	return createProtocolError('MODEL_DOWNLOAD_FAILED', message, { details, retryable });
}

function mapDownloadError(error: unknown): ProtocolError {
	if (isDownloadAttemptFailure(error)) {
		const failure = error as DownloadAttemptFailure;

		if (failure.kind === 'verification') {
			return createProtocolError('MODEL_VERIFICATION_FAILED', failure.message, {
				retryable: false,
			});
		}

		return downloadFailed(failure.message, { reason: 'sources-exhausted' }, true);
	}

	if (isStorageError(error)) {
		if (error.code === 'quota-exceeded') {
			return downloadFailed('Not enough storage space to install the model.', {
				reason: 'insufficient-storage',
			});
		}

		// A commit-time verification failure means the staged bytes do not match
		// the catalog; retrying the download cannot succeed, so it maps to the
		// dedicated non-retryable code instead of a retryable storage failure.
		if (error.code === 'verification-failed') {
			return createProtocolError('MODEL_VERIFICATION_FAILED', error.message, {
				retryable: false,
			});
		}

		return downloadFailed(error.message, { reason: 'storage', storageCode: error.code }, true);
	}

	if (
		!isProtocolError(error) &&
		typeof error === 'object' &&
		error !== null &&
		'message' in error
	) {
		const candidate = error as unknown as { message: unknown; code?: unknown };
		const message = String(candidate.message);
		const code = typeof candidate.code === 'string' ? candidate.code : null;

		return downloadFailed(code ? `${code}: ${message}` : message, { reason: 'unexpected' }, true);
	}

	const message = error instanceof Error ? error.message : String(error);

	return downloadFailed(message, { reason: 'unexpected' }, true);
}

export function createModelManager(options: ModelManagerOptions): ModelManager {
	const { catalog, publish } = options;
	const storageEstimate = options.storageEstimate ?? getStorageEstimate;

	let database: IDBDatabase | null = null;
	let modelRepository: ModelRepository | null = null;
	let operationRepository: OperationRepository | null = null;
	let downloadManager: DownloadManager | null = null;
	let readyPromise: Promise<void> | null = null;
	let destroyed = false;

	const activeDownloads = new Map<string, ActiveDownload>();
	const checkCache = new Map<string, ModelCheckInfo>();
	let checkGeneration = 0;

	// File downloads run sequentially inside one model, but different models
	// started immediately and in parallel: fetches, decode sessions, and
	// IndexedDB writes scaled with the number of initiated pairs. A global
	// slot count bounds the aggregate download work; queued operations keep
	// their accepted status until a slot frees, and a cancellation of a queued
	// download aborts its controller so the pipeline fails fast once it starts.
	const MAX_CONCURRENT_DOWNLOADS = 2;
	const downloadSlotWaiters: Array<() => void> = [];
	let activeDownloadSlots = 0;

	async function withDownloadSlot<T>(task: () => Promise<T>): Promise<T> {
		if (activeDownloadSlots >= MAX_CONCURRENT_DOWNLOADS) {
			await new Promise<void>((resolve) => {
				downloadSlotWaiters.push(resolve);
			});
		} else {
			activeDownloadSlots += 1;
		}

		try {
			return await task();
		} finally {
			const next = downloadSlotWaiters.shift();

			if (next) {
				next();
			} else {
				activeDownloadSlots -= 1;
			}
		}
	}
	const modelLocks = new Map<string, Promise<void>>();

	function withModelLock<T>(modelId: string, task: () => Promise<T>): Promise<T> {
		const previous = modelLocks.get(modelId) ?? Promise.resolve();
		const run = previous.then(task, task);

		modelLocks.set(
			modelId,
			run.then(
				() => undefined,
				() => undefined,
			),
		);

		return run;
	}

	async function ensureReady(): Promise<void> {
		if (!readyPromise) {
			readyPromise = (async () => {
				try {
					const db = await options.openDatabase();

					if (destroyed) {
						db.close();

						throw new Error('The model manager has been destroyed.');
					}

					database = db;
					modelRepository = createModelRepository(db);
					operationRepository = createOperationRepository(db);
					downloadManager = options.createDownloadManager();

					await recover();

					if (destroyed) {
						// destroy() ran while recovery was in flight; the resources
						// opened here are closed by destroy's own cleanup below.
						throw new Error('The model manager has been destroyed.');
					}
				} catch (error) {
					// A failed initialization must not poison every later call: the
					// next handler invocation retries from a clean state.
					if (database) {
						database.close();
						database = null;
					}
					modelRepository = null;
					operationRepository = null;
					downloadManager = null;
					readyPromise = null;

					throw error;
				}
			})();
		}

		await readyPromise;
	}

	function requireRepositories(): {
		modelRepository: ModelRepository;
		operationRepository: OperationRepository;
		downloadManager: DownloadManager;
	} {
		if (!modelRepository || !operationRepository || !downloadManager) {
			throw new Error('The model manager is not initialized.');
		}

		return { modelRepository, operationRepository, downloadManager };
	}

	function deriveModelStatus(modelId: string, installationStatus: ModelStatus | null): ModelStatus {
		if (activeDownloads.has(modelId)) {
			return 'downloading';
		}

		return installationStatus ?? 'not_installed';
	}

	function invalidateCheck(modelId: string): void {
		checkGeneration += 1;
		checkCache.delete(modelId);
	}

	async function publishModelStatus(
		modelId: string,
		previousStatus: ModelStatus,
		status: ModelStatus,
	): Promise<void> {
		invalidateCheck(modelId);

		if (previousStatus === status) {
			return;
		}

		await publish('model.status.changed', { modelId, previousStatus, status });
	}

	async function emitProgress(
		operation: ModelDownloadOperation,
		stage: 'downloading' | 'verifying' | 'installing',
	): Promise<void> {
		const totalBytes = operation.totalBytes;
		const percentage =
			totalBytes !== undefined && totalBytes > 0
				? Math.floor((operation.downloadedBytes / totalBytes) * 100)
				: undefined;

		await publish('model.download.progress', {
			operationId: operation.operationId,
			modelId: operation.modelId,
			downloadedBytes: operation.downloadedBytes,
			totalBytes,
			percentage,
			stage,
		});
	}

	async function ensureDiskSpace(totalBytes: number): Promise<void> {
		let estimate: StorageEstimate;

		try {
			estimate = await storageEstimate();
		} catch {
			return;
		}

		if (estimate.quota === undefined) {
			return;
		}

		const available = estimate.quota - (estimate.usage ?? 0);

		if (available < totalBytes) {
			throw downloadFailed('Not enough storage space to install the model.', {
				reason: 'insufficient-storage',
				requiredBytes: totalBytes,
				availableBytes: Math.max(available, 0),
			});
		}
	}

	async function recover(): Promise<void> {
		const { modelRepository, operationRepository } = requireRepositories();

		const unfinished = await operationRepository.listUnfinished();

		for (const operation of unfinished) {
			if (operation.status === 'installing') {
				const installation = await modelRepository.getInstallation(operation.modelId);

				// A record alone is not proof: the commit must have produced an
				// installed record whose files still resolve, or the operation
				// reported completed for an unavailable model.
				const physicallyInstalled =
					installation?.status === 'installed'
						? await modelRepository.isInstalled({
								modelId: operation.modelId,
								revision: installation.revision,
							})
						: false;

				if (installation && physicallyInstalled) {
					// The commit transaction already created the installation, so the
					// operation succeeded regardless of the catalog revision it came from.
					await operationRepository.update(operation.operationId, {
						status: 'completed',
					});

					await publish('model.download.completed', {
						operationId: operation.operationId,
						modelId: operation.modelId,
					});
					await publishModelStatus(operation.modelId, 'downloading', 'installed');

					continue;
				}
			}

			await operationRepository.update(operation.operationId, { status: 'interrupted' });
			await modelRepository.abortStaging(operation.operationId);

			// An interrupted re-download leaves the previous installation untouched:
			// restore the event stream to the model's actual persisted status.
			const installation = await modelRepository.getInstallation(operation.modelId);
			const restoredStatus: ModelStatus = installation ? installation.status : 'not_installed';
			const observedAsDownloading = operation.status !== 'accepted';

			if (observedAsDownloading) {
				await publishModelStatus(operation.modelId, 'downloading', restoredStatus);
			}
		}

		// A terminal operation whose abort-time cleanup failed keeps its staging
		// chunks until the retention trim; the startup sweep retries the
		// cleanup so one swallowed error self-heals on the next start.
		const terminal = (await operationRepository.listOperations()).filter((operation) =>
			isTerminalOperationStatus(operation.status),
		);

		for (const operation of terminal) {
			await modelRepository.abortStaging(operation.operationId).catch(() => undefined);
		}

		await modelRepository.removeOrphanedFiles();
		await operationRepository.removeTerminalOperations({
			olderThanMs: TERMINAL_OPERATION_RETENTION_MS,
		});
	}

	async function runDownloadPipeline(
		modelId: string,
		operationId: string,
		entry: ModelCatalogEntry,
		previousModelStatus: ModelStatus,
		controller: AbortController,
	): Promise<void> {
		const { modelRepository, operationRepository, downloadManager } = requireRepositories();

		// After a failure or cancellation the model returns to its actual
		// persisted state: a pre-existing installation (e.g. a corrupted one being
		// re-downloaded) was not replaced by the failed attempt.
		const persistedStatusAfterFailure = async (): Promise<ModelStatus> => {
			const installation = await modelRepository.getInstallation(modelId);

			return installation ? installation.status : 'not_installed';
		};

		const finishFailure = async (error: ProtocolError): Promise<void> => {
			await operationRepository.update(operationId, { status: 'failed', error });
			await modelRepository.abortStaging(operationId);
			await publish('model.download.failed', { operationId, modelId, error });
			await publishModelStatus(modelId, 'downloading', await persistedStatusAfterFailure());
		};

		const finishCancellation = async (): Promise<void> => {
			await operationRepository.update(operationId, { status: 'cancelled' });
			await modelRepository.abortStaging(operationId);
			await publishModelStatus(modelId, 'downloading', await persistedStatusAfterFailure());
		};

		try {
			let operation = await operationRepository.update(operationId, { status: 'downloading' });

			await publishModelStatus(modelId, previousModelStatus, 'downloading');
			await emitProgress(operation, 'downloading');

			const fileSpecs: StagedFileSpec[] = [];

			for (const file of entry.files) {
				let chunkIndex = 0;

				const downloadInput: DownloadFileInput = {
					fileId: file.id,
					file,
					signal: controller.signal,
					onDecodedChunk: async (chunk) => {
						await modelRepository.appendStagingChunk({
							operationId,
							revision: entry.revision,
							fileId: file.id,
							chunkIndex,
							chunkData: chunk,
						});

						chunkIndex += 1;
					},
					onStagingReset: async () => {
						await modelRepository.resetStagingFile(operationId, file.id);

						chunkIndex = 0;
					},
				};

				const result = await downloadManager.downloadFile(downloadInput);

				fileSpecs.push({
					fileId: file.id,
					role: file.role,
					sizeBytes: file.sizeBytes,
					sha256: file.sha256,
					source: result.provider,
				});

				operation = await operationRepository.update(operationId, {
					downloadedBytes: operation.downloadedBytes + file.sizeBytes,
				});

				await emitProgress(operation, 'downloading');
			}

			operation = await operationRepository.update(operationId, { status: 'verifying' });

			await emitProgress(operation, 'verifying');

			await modelRepository.commitStaging({
				operationId,
				revision: entry.revision,
				files: fileSpecs,
			});

			operation = (await operationRepository.get(operationId)) ?? operation;

			await emitProgress(operation, 'installing');

			operation = await operationRepository.update(operationId, { status: 'completed' });

			await publish('model.download.completed', { operationId, modelId });
			await publishModelStatus(modelId, 'downloading', 'installed');
		} catch (error) {
			if (destroyed) {
				return;
			}

			if (isAbortError(error)) {
				try {
					await finishCancellation();
				} catch {}

				return;
			}

			try {
				await finishFailure(mapDownloadError(error));
			} catch {}
		} finally {
			const active = activeDownloads.get(modelId);

			if (active?.operationId === operationId) {
				activeDownloads.delete(modelId);
			}
		}
	}

	async function download(
		modelId: string,
		consumerId?: string,
	): Promise<{ operationId: string; status: 'accepted' }> {
		return withModelLock(modelId, async () => {
			await ensureReady();
			requireRepositories();

			const active = activeDownloads.get(modelId);

			if (active) {
				if (consumerId === undefined) {
					active.unmanaged = true;
				} else {
					active.consumers.add(consumerId);
				}

				return { operationId: active.operationId, status: 'accepted' as const };
			}

			const entry = catalog.findModel(modelId);

			if (!entry) {
				throw modelNotFound(modelId);
			}

			const { modelRepository, operationRepository } = requireRepositories();
			const installation = await modelRepository.getInstallation(modelId);

			if (installation?.status === 'installed' && installation.revision === entry.revision) {
				const physicallyInstalled = await modelRepository.isInstalled({
					modelId,
					revision: entry.revision,
				});

				if (physicallyInstalled) {
					throw downloadFailed(`Model "${modelId}" is already installed.`, {
						reason: 'already-installed',
						modelId,
					});
				}

				// The metadata record survived while its files did not: the stale
				// installation must not block re-downloading the model.
			}

			const totalBytes = entry.files.reduce((sum, file) => sum + file.sizeBytes, 0);

			// The commit holds the staged model and the permanent record in one
			// transaction while the previous revision's files are still counted,
			// so a re-download of an existing installation needs headroom for
			// both copies; sizing the preflight to the new bytes alone let the
			// whole transfer finish before quota rejected the install.
			const existingBytes =
				installation?.status === 'installed'
					? installation.fileReferences.reduce((sum, file) => sum + file.sizeBytes, 0)
					: 0;

			await ensureDiskSpace(totalBytes + existingBytes);

			// Downloaded models are long-lived origin data; ask for persistent
			// storage where the browser grants it, so quota pressure cannot evict
			// them between sessions. Best-effort: unsupported or denied is fine.
			try {
				await navigator.storage?.persist?.();
			} catch {}

			const operationId = generateIdentifier();
			const now = Date.now();

			await operationRepository
				.create({
					operationId,
					modelId,
					status: 'accepted',
					downloadedBytes: 0,
					totalBytes,
					createdAt: now,
					updatedAt: now,
				})
				.catch((error: unknown) => {
					// A quota failure while creating the operation must surface as
					// insufficient storage, not as a generic internal error.
					throw mapDownloadError(error);
				});

			const controller = new AbortController();
			const previousModelStatus = deriveModelStatus(modelId, installation?.status ?? null);
			const pipeline = withDownloadSlot(() =>
				runDownloadPipeline(modelId, operationId, entry, previousModelStatus, controller),
			);

			activeDownloads.set(modelId, {
				operationId,
				controller,
				pipeline,
				consumers: new Set(consumerId === undefined ? [] : [consumerId]),
				unmanaged: consumerId === undefined,
			});

			return { operationId, status: 'accepted' as const };
		});
	}

	async function cancelDownload(
		operationId: string,
		consumerId?: string,
	): Promise<{ cancelled: boolean }> {
		await ensureReady();
		requireRepositories();

		const operation = await operationRepository!.get(operationId);

		if (!operation || isTerminalOperationStatus(operation.status)) {
			return { cancelled: false };
		}

		const active = activeDownloads.get(operation.modelId);

		if (active?.operationId === operationId) {
			if (consumerId !== undefined) {
				active.consumers.delete(consumerId);

				if (active.consumers.size > 0 || active.unmanaged) {
					return { cancelled: false };
				}
			}

			active.controller.abort();
			await active.pipeline;

			const settled = await operationRepository!.get(operationId);

			return { cancelled: settled?.status === 'cancelled' };
		}

		// An unfinished operation without an active pipeline cannot be resumed;
		// cancel it in place and drop any staging data it still holds.
		await operationRepository!.update(operationId, { status: 'cancelled' });
		await modelRepository!.abortStaging(operationId);

		return { cancelled: true };
	}

	async function deleteModel(modelId: string): Promise<{ modelId: string; deleted: boolean }> {
		return withModelLock(modelId, async () => {
			await ensureReady();

			const { modelRepository } = requireRepositories();

			if (activeDownloads.has(modelId)) {
				throw createProtocolError(
					'RESOURCE_UNAVAILABLE',
					`Model "${modelId}" is being downloaded and cannot be deleted.`,
					{ details: { modelId } },
				);
			}

			const installation = await modelRepository.getInstallation(modelId);

			if (!installation) {
				return { modelId, deleted: false };
			}

			if (options.usageCoordinator) {
				await options.usageCoordinator.beginDeletion(modelId);
			}

			try {
				if (options.unloadModel) {
					await unloadModelQuietly(modelId);
				}

				const previousStatus = deriveModelStatus(modelId, installation.status);

				await modelRepository.deleteInstallation(modelId);

				await publishModelStatus(modelId, previousStatus, 'not_installed');

				return { modelId, deleted: true };
			} finally {
				options.usageCoordinator?.endDeletion(modelId);
			}
		});
	}

	async function unloadModelQuietly(modelId: string): Promise<void> {
		if (!options.unloadModel) {
			return;
		}

		try {
			await options.unloadModel(modelId);
		} catch (error) {
			if (
				isProtocolError(error) &&
				(error.code === 'ENGINE_NOT_READY' || error.code === 'ENGINE_DISPOSED')
			) {
				return;
			}

			throw error;
		}
	}

	type ModelCheckInfo = {
		modelId: string;
		available: boolean;
		status: ModelStatus;
		operationId?: string;
		installedAt?: number;
		installedBytes?: number;
		downloadBytes?: number;
	};

	async function checkModel(modelId: string): Promise<ModelCheckInfo> {
		await ensureReady();

		const { modelRepository } = requireRepositories();

		const entry = catalog.findModel(modelId);

		if (!entry) {
			throw modelNotFound(modelId);
		}

		const downloadBytes = entry.files.reduce((sum, file) => sum + file.sizeBytes, 0);

		const active = activeDownloads.get(modelId);

		if (active) {
			return {
				modelId,
				available: false,
				status: 'downloading',
				operationId: active.operationId,
				downloadBytes,
			};
		}

		const cached = checkCache.get(modelId);

		if (cached) {
			return { ...cached };
		}

		const generation = checkGeneration;
		const installation = await modelRepository.getInstallation(modelId);

		if (!installation || installation.status === 'corrupted') {
			const status: ModelStatus = installation ? 'corrupted' : 'not_installed';
			const answer: ModelCheckInfo = { modelId, available: false, status, downloadBytes };

			return rememberCheck(generation, answer);
		}

		const usable =
			installation.status === 'installed' &&
			installation.revision === entry.revision &&
			(await modelRepository.isInstalled({ modelId, revision: entry.revision }));

		if (!usable) {
			return rememberCheck(generation, {
				modelId,
				available: false,
				status: 'not_installed',
				downloadBytes,
			});
		}

		return rememberCheck(generation, {
			modelId,
			available: true,
			status: 'installed',
			installedAt: installation.installedAt,
			installedBytes: installation.fileReferences.reduce((sum, file) => sum + file.sizeBytes, 0),
			downloadBytes,
		});
	}

	function rememberCheck(generation: number, answer: ModelCheckInfo): ModelCheckInfo {
		// A status change that lands while the read is in flight invalidates the
		// answer: caching it would pin the pre-change state for the next caller.
		if (generation === checkGeneration && !activeDownloads.has(answer.modelId)) {
			checkCache.set(answer.modelId, answer);
		}

		return { ...answer };
	}

	async function getOperationStatus(operationId: string): Promise<{
		operationId: string;
		modelId: string;
		status: OperationStatus;
		downloadedBytes: number;
		totalBytes?: number;
		error?: ProtocolError;
	}> {
		await ensureReady();
		requireRepositories();

		const operation = await operationRepository!.get(operationId);

		if (!operation) {
			throw createProtocolError(
				'RESOURCE_UNAVAILABLE',
				`Operation "${operationId}" does not exist.`,
				{ details: { operationId } },
			);
		}

		return {
			operationId: operation.operationId,
			modelId: operation.modelId,
			status: operation.status,
			downloadedBytes: operation.downloadedBytes,
			totalBytes: operation.totalBytes,
			error: operation.error,
		};
	}

	async function destroy(): Promise<void> {
		destroyed = true;

		for (const active of activeDownloads.values()) {
			active.controller.abort();
		}

		const pipelines = [...activeDownloads.values()].map((active) => active.pipeline);

		await Promise.allSettled(pipelines);

		activeDownloads.clear();
		modelLocks.clear();

		// An initialization still in flight observes `destroyed` and cleans up
		// after itself; awaiting it closes the race where destroy() would see a
		// partially opened database.
		const initialization = readyPromise;

		if (initialization) {
			await initialization.catch(() => {});
		}

		database?.close();
		database = null;
		modelRepository = null;
		operationRepository = null;
		downloadManager = null;
		readyPromise = null;
	}

	return {
		download,
		cancelDownload,
		deleteModel,
		checkModel,
		invalidateCheck,
		getOperationStatus,
		destroy,
	};
}
