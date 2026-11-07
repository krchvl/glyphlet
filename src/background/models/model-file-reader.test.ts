import type { ModelFileRole } from '@/engine/protocol';
import type { StagedFileSpec } from './model-repository';
import type { ModelDownloadOperation } from '@/background/operations/operation.repository';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createModelFileReader } from './model-file-reader';
import { createModelRepository } from './model-repository';
import type { ModelRepository } from './model-repository';
import { createOperationRepository } from '@/background/operations/operation.repository';
import { openDatabase } from '@/background/storage/model-database';
import {
	MODEL_DB_NAME,
	MODEL_DB_VERSION,
	MODEL_FILE_STORE,
	upgradeModelDatabase,
} from '@/background/storage/model-database';
import { sha256Hex } from '@/models/sha256';

let nextDatabaseId = 0;

type StagedFileFixture = {
	fileId: string;
	role: ModelFileRole;
	chunks: Uint8Array<ArrayBuffer>[];
	spec: StagedFileSpec;
};

function buildFile(fileId: string, role: ModelFileRole, chunkSizes: number[]): StagedFileFixture {
	const chunks = chunkSizes.map((size, index) => {
		const data = new Uint8Array(size);

		data.fill((index % 30) * 8 + 1);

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
		spec: {
			fileId,
			role,
			sizeBytes: totalBytes,
			sha256: sha256Hex(assembled),
			source: 'mozilla',
		},
	};
}

function appendChunks(assembled: Uint8Array, chunk: Uint8Array): Uint8Array {
	const next = new Uint8Array(assembled.length + chunk.length);

	next.set(assembled);
	next.set(chunk, assembled.length);

	return next;
}

describe('createModelFileReader', () => {
	let databaseName: string;
	let setupDb: IDBDatabase;
	let repository: ModelRepository;
	let operations: ReturnType<typeof createOperationRepository>;
	let readerConnections: number;

	beforeEach(async () => {
		nextDatabaseId += 1;
		databaseName = `${MODEL_DB_NAME}-reader-test-${nextDatabaseId}`;

		setupDb = await openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase);
		repository = createModelRepository(setupDb);
		operations = createOperationRepository(setupDb);
		readerConnections = 0;
	});

	afterEach(() => {
		setupDb.close();
	});

	function createReader(sizeLimits: { maxFileBytes?: number; maxTotalBytes?: number } = {}) {
		return createModelFileReader({
			openDatabase: async () => {
				readerConnections += 1;

				return openDatabase(databaseName, MODEL_DB_VERSION, upgradeModelDatabase);
			},
			...sizeLimits,
		});
	}

	async function stageAndCommit(files: StagedFileFixture[], revision = 'rev-1'): Promise<void> {
		const operationId = `op-${revision}`;

		await operations.create({
			operationId,
			modelId: 'en-es',
			status: 'accepted',
			downloadedBytes: 0,
			createdAt: Date.now(),
			updatedAt: Date.now(),
		} satisfies ModelDownloadOperation);
		await operations.update(operationId, { status: 'downloading' });

		for (const file of files) {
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

		await repository.commitStaging({
			operationId,
			revision,
			files: files.map((file) => file.spec),
		});
	}

	it('returns the installed files as ArrayBuffers over a single closed connection', async () => {
		const model = buildFile('model', 'model', [64, 32]);
		const lex = buildFile('lex', 'lex', [16]);

		await stageAndCommit([model, lex]);

		const files = await createReader()({ modelId: 'en-es', revision: 'rev-1' });

		expect(files.map((file) => file.role)).toEqual(['model', 'lex']);
		expect(new Uint8Array(files[0]!.data)).toEqual(
			model.chunks.reduce(appendChunks, new Uint8Array(0)),
		);
		expect(files[0]!.data.byteLength).toBe(96);
		expect(files[1]!.data.byteLength).toBe(16);
		expect(readerConnections).toBe(1);
	});

	it('rejects with MODEL_LOAD_FAILED for a model that is not installed', async () => {
		const read = createReader()({ modelId: 'en-es', revision: 'rev-1' });

		await expect(read).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { modelId: 'en-es', revision: 'rev-1', reason: 'not-installed' },
		});
	});

	it('rejects with MODEL_LOAD_FAILED on a revision mismatch', async () => {
		await stageAndCommit([buildFile('model', 'model', [8])], 'rev-1');

		const read = createReader()({ modelId: 'en-es', revision: 'rev-2' });

		await expect(read).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { modelId: 'en-es', revision: 'rev-2' },
		});
	});

	it('reports MODEL_VERIFICATION_FAILED and marks the installation corrupted', async () => {
		await stageAndCommit([buildFile('model', 'model', [8])]);

		await repository.markCorrupted({ modelId: 'en-es', revision: 'rev-1' });

		const read = createReader()({ modelId: 'en-es', revision: 'rev-1' });

		await expect(read).rejects.toMatchObject({
			code: 'MODEL_VERIFICATION_FAILED',
			details: { modelId: 'en-es', revision: 'rev-1' },
		});
		expect((await repository.getInstallation('en-es'))?.status).toBe('corrupted');
	});

	it('maps a missing file to MODEL_LOAD_FAILED without changing the installation status', async () => {
		const model = buildFile('model', 'model', [8]);

		await stageAndCommit([model]);

		const tx = setupDb.transaction(MODEL_FILE_STORE, 'readwrite');

		tx.objectStore(MODEL_FILE_STORE).delete(model.spec.sha256);

		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
		});

		const read = createReader()({ modelId: 'en-es', revision: 'rev-1' });

		await expect(read).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { modelId: 'en-es', storageCode: 'file-missing' },
		});
		expect((await repository.getInstallation('en-es'))?.status).toBe('installed');
	});

	it('rejects a file above the per-file limit before converting it', async () => {
		await stageAndCommit([buildFile('model', 'model', [8])]);

		const read = createReader({ maxFileBytes: 4 })({ modelId: 'en-es', revision: 'rev-1' });

		await expect(read).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { reason: 'file-too-large' },
		});
	});

	it('rejects when the combined file size exceeds the total limit', async () => {
		await stageAndCommit([buildFile('model', 'model', [8]), buildFile('lex', 'lex', [8])]);

		const read = createReader({ maxTotalBytes: 12 })({ modelId: 'en-es', revision: 'rev-1' });

		await expect(read).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { reason: 'total-size-exceeded', sizeBytes: 16 },
		});
	});
});
