import type { ModelFileRecord, ModelInstallationRecord, StagedFileSpec } from './model-repository';
import type { ModelDownloadOperation } from '@/background/operations/operation.repository';
import type { ModelFileRole } from '@/engine/protocol';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createModelRepository } from './model-repository';
import { createOperationRepository } from '@/background/operations/operation.repository';
import {
	openDatabase,
	requestToPromise,
	transactionDone,
} from '@/background/storage/model-database';
import {
	MODEL_DB_NAME,
	MODEL_DB_VERSION,
	MODEL_FILE_STORE,
	MODEL_INSTALLATION_STORE,
	MODEL_STAGING_CHUNK_STORE,
	OPERATION_STORE,
	upgradeModelDatabase,
} from '@/background/storage/model-database';
import {
	createTestModelDatabase,
	expectStorageError,
	withQuotaAbort,
} from '@/background/storage/testing';
import { sha256Hex } from '@/models/sha256';

type StagedFileFixture = {
	fileId: string;
	role: ModelFileRole;
	chunks: Uint8Array<ArrayBuffer>[];
	spec: StagedFileSpec;
};

function buildFile(
	fileId: string,
	role: ModelFileRole,
	chunkSizes: number[],
	fillSeed = 0,
	source: StagedFileSpec['source'] = 'mozilla',
): StagedFileFixture {
	const chunks = chunkSizes.map((size, index) => {
		const data = new Uint8Array(size);

		data.fill(((index + fillSeed) % 30) * 8 + 1);

		return data;
	});

	const totalBytes = chunkSizes.reduce((sum, size) => sum + size, 0);
	const assembled = new Uint8Array(totalBytes);
	let offset = 0;

	for (const chunk of chunks) {
		assembled.set(chunk, offset);
		offset += chunk.length;
	}

	return {
		fileId,
		role,
		chunks,
		spec: { fileId, role, sizeBytes: totalBytes, sha256: sha256Hex(assembled), source },
	};
}

async function getAllRecords(db: IDBDatabase, storeName: string): Promise<unknown[]> {
	const tx = db.transaction(storeName, 'readonly');

	return requestToPromise<unknown[]>(tx.objectStore(storeName).getAll());
}

async function putRecord(db: IDBDatabase, storeName: string, record: unknown): Promise<void> {
	const tx = db.transaction(storeName, 'readwrite');

	tx.objectStore(storeName).put(record);

	await transactionDone(tx);
}

// Simulates an external mutation of staged chunks between commit verification and the
// commit transaction by hiding one chunk from readwrite snapshot reads.
function withHiddenChunk(
	db: IDBDatabase,
	hiddenKey: { fileId: string; chunkIndex: number },
): IDBDatabase {
	return new Proxy(db, {
		get(target, property, receiver) {
			if (property !== 'transaction') {
				return Reflect.get(target, property, receiver);
			}

			return (storeNames: string | string[], mode: IDBTransactionMode) => {
				const tx = target.transaction(storeNames, mode);

				if (mode !== 'readwrite') {
					return tx;
				}

				return new Proxy(tx, {
					get(txTarget, txProperty, txReceiver) {
						if (txProperty !== 'objectStore') {
							return Reflect.get(txTarget, txProperty, txReceiver);
						}

						return (name: string) => {
							const store = txTarget.objectStore(name);

							if (name !== MODEL_STAGING_CHUNK_STORE) {
								return store;
							}

							return new Proxy(store, {
								get(storeTarget, storeProperty, storeReceiver) {
									if (storeProperty !== 'index') {
										return Reflect.get(storeTarget, storeProperty, storeReceiver);
									}

									return (indexName: string) => {
										const index = storeTarget.index(indexName);

										return new Proxy(index, {
											get(indexTarget, indexProperty, indexReceiver) {
												if (indexProperty !== 'getAll') {
													return Reflect.get(indexTarget, indexProperty, indexReceiver);
												}

												return (query?: IDBValidKey | IDBKeyRange) => {
													const request = indexTarget.getAll(query);

													return new Proxy(request, {
														get(requestTarget, requestProperty, requestReceiver) {
															if (requestProperty === 'result') {
																const result = Reflect.get(requestTarget, 'result');

																if (Array.isArray(result)) {
																	return result.filter(
																		(chunk: { fileId: string; chunkIndex: number }) => {
																			return (
																				chunk.fileId !== hiddenKey.fileId ||
																				chunk.chunkIndex !== hiddenKey.chunkIndex
																			);
																		},
																	);
																}

																return result;
															}

															return Reflect.get(requestTarget, requestProperty, requestReceiver);
														},
														set(requestTarget, requestProperty, value, requestReceiver) {
															return Reflect.set(
																requestTarget,
																requestProperty,
																value,
																requestReceiver,
															);
														},
													});
												};
											},
										});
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

describe('modelRepository', () => {
	let db: IDBDatabase;
	let repository: ReturnType<typeof createModelRepository>;
	let operations: ReturnType<typeof createOperationRepository>;

	beforeEach(async () => {
		db = await createTestModelDatabase();
		repository = createModelRepository(db);
		operations = createOperationRepository(db);
	});

	afterEach(() => {
		db.close();
	});

	async function stageAndCommit(options: {
		modelId?: string;
		revision?: string;
		files: StagedFileFixture[];
	}): Promise<{ operationId: string; installation: ModelInstallationRecord }> {
		const modelId = options.modelId ?? 'en-es';
		const revision = options.revision ?? 'rev-1';
		const operationId = `op-${modelId}-${revision}`;

		const operation: ModelDownloadOperation = {
			operationId,
			modelId,
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		};

		await operations.create(operation);
		await operations.update(operationId, { status: 'downloading' });

		for (const file of options.files) {
			for (const [index, chunk] of file.chunks.entries()) {
				await repository.appendStagingChunk({
					operationId,
					revision,
					fileId: file.fileId,
					chunkIndex: index,
					chunkData: chunk,
				});
			}
		}

		await operations.update(operationId, { status: 'verifying' });

		const installation = await repository.commitStaging({
			operationId,
			revision,
			files: options.files.map((file) => file.spec),
		});

		return { operationId, installation };
	}

	it('commits staged files and records the installation', async () => {
		const model = buildFile('model', 'model', [64, 32]);
		const lex = buildFile('lex', 'lex', [16]);
		const before = Date.now();

		const { operationId, installation } = await stageAndCommit({ files: [model, lex] });

		expect(installation.modelId).toBe('en-es');
		expect(installation.revision).toBe('rev-1');
		expect(installation.status).toBe('installed');
		expect(installation.installedAt).toBeGreaterThanOrEqual(before);
		expect(installation.fileReferences).toEqual([
			{
				fileId: 'model',
				role: 'model',
				sha256: model.spec.sha256,
				sizeBytes: 96,
				source: 'mozilla',
			},
			{ fileId: 'lex', role: 'lex', sha256: lex.spec.sha256, sizeBytes: 16, source: 'mozilla' },
		]);

		expect((await operations.get(operationId))?.status).toBe('installing');
		expect(await repository.getInstallation('en-es')).toEqual(installation);
		expect(await repository.listInstallations()).toEqual([installation]);
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(true);

		const contents = await repository.readInstallationFiles({
			modelId: 'en-es',
			revision: 'rev-1',
		});

		expect(contents).toEqual([
			{ fileId: 'model', role: 'model', data: expect.any(Blob) },
			{ fileId: 'lex', role: 'lex', data: expect.any(Blob) },
		]);

		expect(new Uint8Array(await contents![0]!.data.arrayBuffer())).toEqual(
			new Uint8Array([...model.chunks[0]!, ...model.chunks[1]!]),
		);
	});

	it('removes staged chunks after a successful commit', async () => {
		const model = buildFile('model', 'model', [8]);

		await stageAndCommit({ files: [model] });

		expect((await getAllRecords(db, MODEL_STAGING_CHUNK_STORE)).length).toBe(0);

		await expectStorageError(repository.abortStaging('op-en-es-rev-1'), 'staging-not-active');
	});

	it('rejects append for a missing operation and non-downloading statuses', async () => {
		const input = {
			operationId: 'op-1',
			revision: 'rev-1',
			fileId: 'model',
			chunkIndex: 0,
			chunkData: new Uint8Array([1]),
		};

		await expectStorageError(repository.appendStagingChunk(input), 'staging-not-active');

		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await expectStorageError(repository.appendStagingChunk(input), 'staging-not-active');

		await operations.update('op-1', { status: 'downloading' });

		await repository.appendStagingChunk(input);

		await operations.update('op-1', { status: 'verifying' });

		await expectStorageError(
			repository.appendStagingChunk({ ...input, chunkIndex: 1 }),
			'staging-not-active',
		);
	});

	it('rejects a second revision inside one staging operation', async () => {
		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });

		const chunk = {
			operationId: 'op-1',
			fileId: 'model',
			chunkIndex: 0,
			chunkData: new Uint8Array([1]),
		};

		await repository.appendStagingChunk({ ...chunk, revision: 'rev-1' });

		await expectStorageError(
			repository.appendStagingChunk({ ...chunk, chunkIndex: 1, revision: 'rev-2' }),
			'staging-revision-mismatch',
		);
	});

	it('rejects commit for an unknown operation and for a non-verifying status', async () => {
		const files = [buildFile('model', 'model', [8])];

		await expectStorageError(
			repository.commitStaging({
				operationId: 'missing',
				revision: 'rev-1',
				files: files.map((file) => file.spec),
			}),
			'operation-not-found',
		);

		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });

		await expectStorageError(
			repository.commitStaging({
				operationId: 'op-1',
				revision: 'rev-1',
				files: files.map((file) => file.spec),
			}),
			'staging-not-active',
		);
	});

	it.each(['missing', 'gap', 'size-mismatch', 'sha256-mismatch', 'revision-mismatch'] as const)(
		'fails verification with reason "%s" and keeps staging intact',
		async (reason) => {
			const model = buildFile('model', 'model', [8]);

			await operations.create({
				operationId: 'op-1',
				modelId: 'en-es',
				status: 'accepted',
				downloadedBytes: 0,
				createdAt: Date.now(),
				updatedAt: Date.now(),
			});

			await operations.update('op-1', { status: 'downloading' });

			if (reason === 'missing') {
				await repository.appendStagingChunk({
					operationId: 'op-1',
					revision: 'rev-1',
					fileId: 'other',
					chunkIndex: 0,
					chunkData: model.chunks[0]!,
				});
			} else if (reason === 'gap') {
				await repository.appendStagingChunk({
					operationId: 'op-1',
					revision: 'rev-1',
					fileId: 'model',
					chunkIndex: 0,
					chunkData: model.chunks[0]!,
				});
				await repository.appendStagingChunk({
					operationId: 'op-1',
					revision: 'rev-1',
					fileId: 'model',
					chunkIndex: 2,
					chunkData: model.chunks[0]!,
				});
			} else {
				await repository.appendStagingChunk({
					operationId: 'op-1',
					revision: reason === 'revision-mismatch' ? 'rev-other' : 'rev-1',
					fileId: 'model',
					chunkIndex: 0,
					chunkData: model.chunks[0]!,
				});
			}

			await operations.update('op-1', { status: 'verifying' });

			const spec: StagedFileSpec =
				reason === 'size-mismatch'
					? { ...model.spec, sizeBytes: model.spec.sizeBytes + 1 }
					: reason === 'sha256-mismatch'
						? { ...model.spec, sha256: sha256Hex(new Uint8Array([9])) }
						: model.spec;

			await expectStorageError(
				repository.commitStaging({
					operationId: 'op-1',
					revision: 'rev-1',
					files: [spec],
				}),
				'verification-failed',
			);

			expect(await repository.getInstallation('en-es')).toBeNull();
			expect((await operations.get('op-1'))?.status).toBe('verifying');

			const chunks = await getAllRecords(db, MODEL_STAGING_CHUNK_STORE);

			expect(chunks.length).toBe(reason === 'gap' ? 2 : 1);
		},
	);

	it('detects staged chunks that changed between verification and commit', async () => {
		const model = buildFile('model', 'model', [8]);

		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });

		await repository.appendStagingChunk({
			operationId: 'op-1',
			revision: 'rev-1',
			fileId: 'model',
			chunkIndex: 0,
			chunkData: model.chunks[0]!,
		});

		await operations.update('op-1', { status: 'verifying' });

		const wrapped = createModelRepository(withHiddenChunk(db, { fileId: 'model', chunkIndex: 0 }));

		await expectStorageError(
			wrapped.commitStaging({
				operationId: 'op-1',
				revision: 'rev-1',
				files: [model.spec],
			}),
			'staging-changed',
		);

		expect(await repository.getInstallation('en-es')).toBeNull();
		expect((await getAllRecords(db, MODEL_FILE_STORE)).length).toBe(0);
		expect((await getAllRecords(db, MODEL_STAGING_CHUNK_STORE)).length).toBe(1);
		expect((await operations.get('op-1'))?.status).toBe('verifying');
	});

	it('rolls the commit back when the quota is exceeded and keeps staging usable', async () => {
		const modelV1 = buildFile('model', 'model', [8]);
		const lexShared = buildFile('lex', 'lex', [8], 1);

		await stageAndCommit({ files: [modelV1, lexShared] });

		const modelV2 = buildFile('model', 'model', [12]);

		await operations.create({
			operationId: 'op-en-es-rev-2',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-en-es-rev-2', { status: 'downloading' });

		for (const [index, chunk] of modelV2.chunks.entries()) {
			await repository.appendStagingChunk({
				operationId: 'op-en-es-rev-2',
				revision: 'rev-2',
				fileId: 'model',
				chunkIndex: index,
				chunkData: chunk,
			});
		}

		for (const [index, chunk] of lexShared.chunks.entries()) {
			await repository.appendStagingChunk({
				operationId: 'op-en-es-rev-2',
				revision: 'rev-2',
				fileId: 'lex',
				chunkIndex: index,
				chunkData: chunk,
			});
		}

		await operations.update('op-en-es-rev-2', { status: 'verifying' });

		const failing = createModelRepository(withQuotaAbort(db, OPERATION_STORE));

		await expectStorageError(
			failing.commitStaging({
				operationId: 'op-en-es-rev-2',
				revision: 'rev-2',
				files: [modelV2.spec, lexShared.spec],
			}),
			'quota-exceeded',
		);

		expect((await repository.getInstallation('en-es'))?.revision).toBe('rev-1');
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(true);
		expect((await operations.get('op-en-es-rev-2'))?.status).toBe('verifying');

		const fileHashes = (await getAllRecords(db, MODEL_FILE_STORE)).map(
			(record) => (record as ModelFileRecord).sha256,
		);

		expect(fileHashes).toEqual([modelV1.spec.sha256, lexShared.spec.sha256]);
		expect((await getAllRecords(db, MODEL_STAGING_CHUNK_STORE)).length).toBe(
			modelV2.chunks.length + lexShared.chunks.length,
		);

		await operations.update('op-en-es-rev-2', { status: 'failed' });

		expect(await repository.abortStaging('op-en-es-rev-2')).toEqual({ removed: true });
		expect((await getAllRecords(db, MODEL_STAGING_CHUNK_STORE)).length).toBe(0);
	});

	it('maps a quota failure during append to quota-exceeded', async () => {
		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });

		const failing = createModelRepository(withQuotaAbort(db, MODEL_STAGING_CHUNK_STORE));

		await expectStorageError(
			failing.appendStagingChunk({
				operationId: 'op-1',
				revision: 'rev-1',
				fileId: 'model',
				chunkIndex: 0,
				chunkData: new Uint8Array([1]),
			}),
			'quota-exceeded',
		);
	});

	it('replaces the previous revision and keeps shared files', async () => {
		const modelV1 = buildFile('model', 'model', [8]);
		const modelV2 = buildFile('model', 'model', [12]);
		const lexShared = buildFile('lex', 'lex', [8]);

		await stageAndCommit({ files: [modelV1, lexShared] });
		await stageAndCommit({ revision: 'rev-2', files: [modelV2, lexShared] });

		const installation = await repository.getInstallation('en-es');

		expect(installation?.revision).toBe('rev-2');
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(false);
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-2' })).toBe(true);

		const fileHashes = (await getAllRecords(db, MODEL_FILE_STORE)).map(
			(record) => (record as ModelFileRecord).sha256,
		);

		expect(fileHashes.sort()).toEqual([lexShared.spec.sha256, modelV2.spec.sha256].sort());
	});

	it('keeps a shared file while another installation references it', async () => {
		const lexShared = buildFile('lex', 'lex', [8]);
		const modelA = buildFile('model', 'model', [8]);
		const modelB = buildFile('model', 'model', [16]);

		await stageAndCommit({ modelId: 'en-es', files: [modelA, lexShared] });
		await stageAndCommit({ modelId: 'en-fr', files: [modelB, { ...lexShared, fileId: 'lex' }] });

		await repository.deleteInstallation('en-es');

		expect(await repository.getInstallation('en-es')).toBeNull();
		expect(await repository.isInstalled({ modelId: 'en-fr', revision: 'rev-1' })).toBe(true);

		const fileHashes = (await getAllRecords(db, MODEL_FILE_STORE)).map(
			(record) => (record as ModelFileRecord).sha256,
		);

		expect(fileHashes.sort()).toEqual([lexShared.spec.sha256, modelB.spec.sha256].sort());

		await repository.deleteInstallation('en-fr');

		const remaining = await getAllRecords(db, MODEL_FILE_STORE);

		expect(remaining).toEqual([]);
	});

	it('returns deleted false for unknown and already deleted installations', async () => {
		expect(await repository.deleteInstallation('en-es')).toEqual({ deleted: false });

		await stageAndCommit({ files: [buildFile('model', 'model', [8])] });

		expect(await repository.deleteInstallation('en-es')).toEqual({ deleted: true });
		expect(await repository.deleteInstallation('en-es')).toEqual({ deleted: false });
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(false);
	});

	it('marks an installation corrupted and excludes it from isInstalled', async () => {
		await stageAndCommit({ files: [buildFile('model', 'model', [8])] });

		expect(await repository.markCorrupted({ modelId: 'en-es', revision: 'rev-1' })).toBe(true);
		expect((await repository.getInstallation('en-es'))?.status).toBe('corrupted');
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(false);
		expect(await repository.markCorrupted({ modelId: 'missing', revision: 'rev-1' })).toBe(false);
	});

	it('treats an installation with missing or altered files as not installed', async () => {
		const model = buildFile('model', 'model', [8]);

		await stageAndCommit({ files: [model] });

		await putRecord(db, MODEL_FILE_STORE, {
			sha256: model.spec.sha256,
			sizeBytes: 999,
			data: new Blob([model.chunks[0]!]),
		});

		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(false);

		await putRecord(db, MODEL_FILE_STORE, {
			sha256: model.spec.sha256,
			sizeBytes: model.spec.sizeBytes,
			data: new Blob([model.chunks[0]!]),
		});

		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(true);

		const tx = db.transaction(MODEL_FILE_STORE, 'readwrite');

		tx.objectStore(MODEL_FILE_STORE).delete(model.spec.sha256);

		await transactionDone(tx);

		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(false);
	});

	it('removes orphaned files only', async () => {
		const model = buildFile('model', 'model', [8]);

		await stageAndCommit({ files: [model] });

		const orphan = buildFile('unused', 'lex', [8], 1);

		await putRecord(db, MODEL_FILE_STORE, {
			sha256: orphan.spec.sha256,
			sizeBytes: orphan.spec.sizeBytes,
			data: new Blob(orphan.chunks),
		});

		expect(await repository.removeOrphanedFiles()).toEqual({ removed: 1 });

		const fileHashes = (await getAllRecords(db, MODEL_FILE_STORE)).map(
			(record) => (record as ModelFileRecord).sha256,
		);

		expect(fileHashes).toEqual([model.spec.sha256]);
	});

	it('returns null from readInstallationFiles for an unknown model', async () => {
		expect(
			await repository.readInstallationFiles({ modelId: 'en-es', revision: 'rev-1' }),
		).toBeNull();
	});

	it('throws a typed error when a referenced file is missing at read time', async () => {
		const model = buildFile('model', 'model', [8]);

		await stageAndCommit({ files: [model] });

		const tx = db.transaction(MODEL_FILE_STORE, 'readwrite');

		tx.objectStore(MODEL_FILE_STORE).delete(model.spec.sha256);

		await transactionDone(tx);

		await expectStorageError(
			repository.readInstallationFiles({ modelId: 'en-es', revision: 'rev-1' }),
			'file-missing',
		);
	});

	it('keeps installations and operations across close and reopen for reconciliation', async () => {
		const name = `${MODEL_DB_NAME}-reopen`;
		const model = buildFile('model', 'model', [8]);

		const first = await openDatabase(name, MODEL_DB_VERSION, upgradeModelDatabase);
		const firstRepository = createModelRepository(first);
		const firstOperations = createOperationRepository(first);

		const operation: ModelDownloadOperation = {
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		};

		await firstOperations.create(operation);
		await firstOperations.update('op-1', { status: 'downloading' });

		for (const [index, chunk] of model.chunks.entries()) {
			await firstRepository.appendStagingChunk({
				operationId: 'op-1',
				revision: 'rev-1',
				fileId: 'model',
				chunkIndex: index,
				chunkData: chunk,
			});
		}

		await firstOperations.update('op-1', { status: 'verifying' });
		await firstRepository.commitStaging({
			operationId: 'op-1',
			revision: 'rev-1',
			files: [model.spec],
		});

		first.close();

		const second = await openDatabase(name, MODEL_DB_VERSION, upgradeModelDatabase);
		const secondRepository = createModelRepository(second);
		const secondOperations = createOperationRepository(second);

		expect((await secondOperations.get('op-1'))?.status).toBe('installing');
		expect(await secondRepository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(true);

		await secondOperations.update('op-1', { status: 'completed' });

		expect((await secondOperations.get('op-1'))?.status).toBe('completed');

		second.close();
	});

	it('rejects an empty file set on commit', async () => {
		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });
		await operations.update('op-1', { status: 'verifying' });

		await expectStorageError(
			repository.commitStaging({
				operationId: 'op-1',
				revision: 'rev-1',
				files: [],
			}),
			'invalid-argument',
		);

		expect(await repository.getInstallation('en-es')).toBeNull();
	});

	it('rejects a file set with duplicate file ids', async () => {
		const model = buildFile('model', 'model', [8]);

		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });

		for (const [index, chunk] of model.chunks.entries()) {
			await repository.appendStagingChunk({
				operationId: 'op-1',
				revision: 'rev-1',
				fileId: 'model',
				chunkIndex: index,
				chunkData: chunk,
			});
		}

		await operations.update('op-1', { status: 'verifying' });

		await expectStorageError(
			repository.commitStaging({
				operationId: 'op-1',
				revision: 'rev-1',
				files: [model.spec, { ...model.spec, role: 'lex' }],
			}),
			'invalid-argument',
		);
	});

	it('rejects a repeated chunk index instead of overwriting it', async () => {
		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });

		const chunk = {
			operationId: 'op-1',
			revision: 'rev-1',
			fileId: 'model',
			chunkData: new Uint8Array([1]),
		};

		await repository.appendStagingChunk({ ...chunk, chunkIndex: 0 });

		await expectStorageError(
			repository.appendStagingChunk({ ...chunk, chunkIndex: 0 }),
			'staging-chunk-exists',
		);

		const chunks = await getAllRecords(db, MODEL_STAGING_CHUNK_STORE);

		expect(chunks.length).toBe(1);
	});

	it.each([-1, 0.5, Number.NaN])(
		'rejects chunk index %p as an invalid argument',
		async (chunkIndex) => {
			await expectStorageError(
				repository.appendStagingChunk({
					operationId: 'op-1',
					revision: 'rev-1',
					fileId: 'model',
					chunkIndex,
					chunkData: new Uint8Array([1]),
				}),
				'invalid-argument',
			);
		},
	);

	it('refuses to read a corrupted installation', async () => {
		await stageAndCommit({ files: [buildFile('model', 'model', [8])] });

		await repository.markCorrupted({ modelId: 'en-es', revision: 'rev-1' });

		await expectStorageError(
			repository.readInstallationFiles({ modelId: 'en-es', revision: 'rev-1' }),
			'verification-failed',
		);
	});

	it('refuses to read a file whose Blob size drifts from the metadata', async () => {
		const model = buildFile('model', 'model', [8]);

		await stageAndCommit({ files: [model] });

		await putRecord(db, MODEL_FILE_STORE, {
			sha256: model.spec.sha256,
			sizeBytes: model.spec.sizeBytes,
			data: new Blob([model.chunks[0]!, model.chunks[0]!]),
		});

		await expectStorageError(
			repository.readInstallationFiles({ modelId: 'en-es', revision: 'rev-1' }),
			'verification-failed',
		);
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(false);
	});

	it('rejects cancellation after a successful commit', async () => {
		const { operationId } = await stageAndCommit({ files: [buildFile('model', 'model', [8])] });

		expect((await operations.get(operationId))?.status).toBe('installing');
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-1' })).toBe(true);

		await expectStorageError(
			operations.update(operationId, { status: 'cancelled' }),
			'invalid-state-transition',
		);
	});

	it('removes leftover staging data for terminal operations', async () => {
		await operations.create({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update('op-1', { status: 'downloading' });

		await repository.appendStagingChunk({
			operationId: 'op-1',
			revision: 'rev-1',
			fileId: 'model',
			chunkIndex: 0,
			chunkData: new Uint8Array([1]),
		});

		await operations.update('op-1', { status: 'failed' });

		expect(await repository.abortStaging('op-1')).toEqual({ removed: true });
		expect(await repository.abortStaging('op-1')).toEqual({ removed: false });
	});

	it('maps a quota failure in markCorrupted to quota-exceeded', async () => {
		await stageAndCommit({ files: [buildFile('model', 'model', [8])] });

		const failing = createModelRepository(withQuotaAbort(db, MODEL_INSTALLATION_STORE));

		await expectStorageError(
			failing.markCorrupted({ modelId: 'en-es', revision: 'rev-1' }),
			'quota-exceeded',
		);

		expect((await repository.getInstallation('en-es'))?.status).toBe('installed');
	});

	it('refuses to corrupt or read a superseded revision', async () => {
		const modelV2 = buildFile('model', 'model', [12]);

		await stageAndCommit({ files: [buildFile('model', 'model', [8])] });
		await stageAndCommit({ revision: 'rev-2', files: [modelV2] });

		await expectStorageError(
			repository.markCorrupted({ modelId: 'en-es', revision: 'rev-1' }),
			'installation-revision-mismatch',
		);

		await expectStorageError(
			repository.readInstallationFiles({ modelId: 'en-es', revision: 'rev-1' }),
			'installation-revision-mismatch',
		);

		expect((await repository.getInstallation('en-es'))?.status).toBe('installed');
		expect(await repository.isInstalled({ modelId: 'en-es', revision: 'rev-2' })).toBe(true);

		await expectStorageError(
			repository.readInstallationFiles({ modelId: 'en-es', revision: 'rev-3' }),
			'installation-revision-mismatch',
		);
	});

	it('normalizes staged chunks to Blobs and commits a many-chunk file', async () => {
		const chunkSize = 64 * 1024;
		const chunkSizes = Array.from({ length: 24 }, () => chunkSize);
		const model = buildFile('model', 'model', chunkSizes);
		const operationId = 'op-en-es-rev-1';

		await operations.create({
			operationId,
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		});

		await operations.update(operationId, { status: 'downloading' });

		for (const [index, chunk] of model.chunks.entries()) {
			await repository.appendStagingChunk({
				operationId,
				revision: 'rev-1',
				fileId: 'model',
				chunkIndex: index,
				chunkData: chunk,
			});
		}

		const staged = (await getAllRecords(db, MODEL_STAGING_CHUNK_STORE)) as {
			chunkData: unknown;
		}[];

		expect(staged.length).toBe(24);

		for (const record of staged) {
			expect(record.chunkData).toBeInstanceOf(Blob);
		}

		await operations.update(operationId, { status: 'verifying' });

		const installation = await repository.commitStaging({
			operationId,
			revision: 'rev-1',
			files: [model.spec],
		});

		const fileRecord = (await getAllRecords(db, MODEL_FILE_STORE)).at(0) as
			{ data: unknown } | undefined;

		expect(installation.fileReferences).toEqual([
			{
				fileId: 'model',
				role: 'model',
				sha256: model.spec.sha256,
				sizeBytes: 24 * chunkSize,
				source: 'mozilla',
			},
		]);
		expect(fileRecord?.data).toBeInstanceOf(Blob);

		const contents = await repository.readInstallationFiles({
			modelId: 'en-es',
			revision: 'rev-1',
		});

		expect((await contents![0]!.data.arrayBuffer()).byteLength).toBe(24 * chunkSize);
	});

	it('rejects failure of an operation whose model is already installed', async () => {
		const { operationId } = await stageAndCommit({ files: [buildFile('model', 'model', [8])] });

		await expectStorageError(
			operations.update(operationId, { status: 'failed' }),
			'invalid-state-transition',
		);

		expect((await operations.get(operationId))?.status).toBe('installing');
	});

	describe('resetStagingFile', () => {
		async function createDownloadingOperation(
			repository: ReturnType<typeof createModelRepository>,
			operations: ReturnType<typeof createOperationRepository>,
		): Promise<string> {
			await operations.create({
				operationId: 'op-1',
				modelId: 'en-es',
				status: 'accepted',
				downloadedBytes: 0,
				createdAt: Date.now(),
				updatedAt: Date.now(),
			});
			await operations.update('op-1', { status: 'downloading' });

			return 'op-1';
		}

		it('removes only the chunks of the target file and keeps other files staged', async () => {
			const operationId = await createDownloadingOperation(repository, operations);

			for (const [index, chunk] of buildFile('model', 'model', [8, 8]).chunks.entries()) {
				await repository.appendStagingChunk({
					operationId,
					revision: 'rev-1',
					fileId: 'model',
					chunkIndex: index,
					chunkData: chunk,
				});
			}

			await repository.appendStagingChunk({
				operationId,
				revision: 'rev-1',
				fileId: 'lex',
				chunkIndex: 0,
				chunkData: new Uint8Array(8),
			});

			const result = await repository.resetStagingFile(operationId, 'model');

			expect(result).toEqual({ removed: true });

			const staged = (await getAllRecords(db, MODEL_STAGING_CHUNK_STORE)) as {
				fileId: string;
			}[];

			expect(staged.map((chunk) => chunk.fileId)).toEqual(['lex']);
		});

		it('reports that nothing was removed when the file has no staged chunks', async () => {
			const operationId = await createDownloadingOperation(repository, operations);

			expect(await repository.resetStagingFile(operationId, 'model')).toEqual({ removed: false });
		});

		it('rejects resetting while the operation is not downloading', async () => {
			const operationId = await createDownloadingOperation(repository, operations);

			await repository.appendStagingChunk({
				operationId,
				revision: 'rev-1',
				fileId: 'model',
				chunkIndex: 0,
				chunkData: new Uint8Array(8),
			});

			await operations.update(operationId, { status: 'verifying' });

			await expectStorageError(
				repository.resetStagingFile(operationId, 'model'),
				'staging-not-active',
			);

			const staged = (await getAllRecords(db, MODEL_STAGING_CHUNK_STORE)).length;

			expect(staged).toBe(1);
		});

		it('rejects resetting for an unknown operation', async () => {
			await expectStorageError(
				repository.resetStagingFile('missing', 'model'),
				'staging-not-active',
			);
		});
	});

	it('records the provider of every file separately', async () => {
		const model = buildFile('model', 'model', [8], 0, 'mozilla');
		const lex = buildFile('lex', 'lex', [8], 1, 'glyphlet-mirror');

		const { installation } = await stageAndCommit({ files: [model, lex] });

		expect(installation.fileReferences).toEqual([
			{
				fileId: 'model',
				role: 'model',
				sha256: model.spec.sha256,
				sizeBytes: 8,
				source: 'mozilla',
			},
			{
				fileId: 'lex',
				role: 'lex',
				sha256: lex.spec.sha256,
				sizeBytes: 8,
				source: 'glyphlet-mirror',
			},
		]);
	});
});
