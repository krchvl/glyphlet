import { describe, expect, it, vi } from 'vitest';

import { createDownloadManager, isDownloadAttemptFailure } from './download-manager';
import { DECODE_FIXTURE_DECODED_BYTES, DECODE_FIXTURE_SHA256, readDecodeFixture } from './testing';
import { ZSTD_PUSH_CHUNK_BYTES } from './zstd-decode-protocol';
import { createZstdPushHandler } from './zstd-decode-worker-core';
import type { ZstdDecoder } from './zstd-decoder';
import type { DownloadSource, ModelFileEntry } from '@/models/types';
import { sha256Hex } from '@/models/sha256';

const MOZILLA_URL = 'https://firefox-settings-attachments.cdn.mozilla.net/main/model.zst';
const MIRROR_URL = 'https://mirror.example.net/main/model.zst';

function wireSource(
	url: string,
	wireBytes: Uint8Array,
	provider: DownloadSource['provider'] = 'mozilla',
	encoding: DownloadSource['encoding'] = 'zstd',
): DownloadSource {
	return { provider, url, sizeBytes: wireBytes.length, sha256: sha256Hex(wireBytes), encoding };
}

function fileEntry(
	sources: DownloadSource[],
	decodedBytes: number,
	decodedSha256: string,
): ModelFileEntry {
	return {
		id: 'model.bin',
		role: 'model',
		sizeBytes: decodedBytes,
		sha256: decodedSha256,
		sources,
		provenance: { recordId: 'record-1', lastModified: 0 },
	};
}

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(chunk);
			}

			controller.close();
		},
	});
}

function streamThatBreaksAfter(first: Uint8Array[]): ReadableStream<Uint8Array> {
	return new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of first) {
				controller.enqueue(chunk);
			}
		},
		pull() {
			throw new TypeError('network error');
		},
	});
}

function fakeResponse(url: string, body: ReadableStream<Uint8Array> | null): Response {
	return { ok: true, status: 200, url, body } as unknown as Response;
}

type RecordedPush = { length: number; last: boolean };

// Runs the real fzstd decode logic in-process: the browser worker is not available
// under vitest, and the decode contract under test is the push handler's.
function createInlineZstdDecoder(): ZstdDecoder {
	let handlePush: ((chunk: Uint8Array, last: boolean) => void) | null = null;
	let collected: Uint8Array<ArrayBuffer>[] = [];
	let failure: string | null = null;

	return {
		push: async (chunk: Uint8Array, last: boolean) => {
			if (!handlePush) {
				handlePush = createZstdPushHandler({
					onDecoded: (chunks) => {
						collected.push(...chunks);
					},
					onError: (message) => {
						failure = message;
					},
				});
			}

			collected = [];
			failure = null;

			handlePush(chunk, last);

			if (failure) {
				throw new Error(failure);
			}

			return collected;
		},
		destroy: vi.fn(),
	};
}

function recordingDecoder(pushed: RecordedPush[]): ZstdDecoder {
	return {
		push: async (chunk: Uint8Array, last: boolean) => {
			pushed.push({ length: chunk.length, last });

			return [];
		},
		destroy: vi.fn(),
	};
}

function createInput(options: {
	file: ModelFileEntry;
	fetchImpl: ReturnType<typeof vi.fn>;
	signal?: AbortSignal;
	staged?: Uint8Array[];
	resets?: number[];
}) {
	const staged = options.staged ?? [];
	const resets = options.resets ?? [];

	return {
		fileId: options.file.id,
		file: options.file,
		signal: options.signal ?? new AbortController().signal,
		onDecodedChunk: async (chunk: Uint8Array) => {
			staged.push(chunk);
		},
		onStagingReset: async () => {
			resets.push(resets.length);
			staged.length = 0;
		},
		staged,
		resets,
	};
}

describe('createDownloadManager', () => {
	it('downloads and decodes the fixture, staging ordered chunks', async () => {
		const fixture = readDecodeFixture();
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		const manager = createDownloadManager({
			createZstdDecoder: () => createInlineZstdDecoder(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, fixture)],
				DECODE_FIXTURE_DECODED_BYTES,
				DECODE_FIXTURE_SHA256,
			),
			fetchImpl,
		});

		const result = await manager.downloadFile(input);

		expect(result).toEqual({ provider: 'mozilla', decodedBytes: DECODE_FIXTURE_DECODED_BYTES });
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		expect(input.resets).toHaveLength(0);

		const assembled = new Uint8Array(input.staged.reduce((sum, chunk) => sum + chunk.length, 0));
		let offset = 0;

		for (const chunk of input.staged) {
			assembled.set(chunk, offset);
			offset += chunk.length;
		}

		expect(sha256Hex(assembled)).toBe(DECODE_FIXTURE_SHA256);
	});

	it('batches decoded output into fixed-size staging chunks', async () => {
		const fixture = readDecodeFixture();
		const stagingChunkSize = 50 * 1024;
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		const manager = createDownloadManager({
			createZstdDecoder: () => createInlineZstdDecoder(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
			stagingChunkSize,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, fixture)],
				DECODE_FIXTURE_DECODED_BYTES,
				DECODE_FIXTURE_SHA256,
			),
			fetchImpl,
		});

		await manager.downloadFile(input);

		const lastChunk = input.staged.at(-1)!;

		expect(input.staged.length).toBeGreaterThan(1);
		expect(input.staged.slice(0, -1).every((chunk) => chunk.length === stagingChunkSize)).toBe(
			true,
		);
		expect(lastChunk.length).toBeLessThanOrEqual(stagingChunkSize);
	});

	it('splits wire chunks into bounded decoder pushes with a final empty push', async () => {
		const wire = new Uint8Array(2 * ZSTD_PUSH_CHUNK_BYTES + 1000);
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([wire]))));
		const pushed: RecordedPush[] = [];
		const manager = createDownloadManager({
			createZstdDecoder: () => recordingDecoder(pushed),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const emptySha256 = sha256Hex(new Uint8Array(0));

		const input = createInput({
			file: fileEntry([wireSource(MOZILLA_URL, wire)], 0, emptySha256),
			fetchImpl,
		});

		await manager.downloadFile(input);

		expect(pushed.map((push) => push.length)).toEqual([
			ZSTD_PUSH_CHUNK_BYTES,
			ZSTD_PUSH_CHUNK_BYTES,
			1000,
			0,
		]);
		expect(pushed.slice(0, -1).every((push) => push.last === false)).toBe(true);
		expect(pushed.at(-1)).toEqual({ length: 0, last: true });
	});

	it('resets staging and retries the next source after a mid-stream network failure', async () => {
		const fixture = readDecodeFixture();
		const half = fixture.length / 2;
		const fetchImpl = vi
			.fn()
			.mockImplementationOnce(() =>
				Promise.resolve(
					fakeResponse(MOZILLA_URL, streamThatBreaksAfter([fixture.subarray(0, half)])),
				),
			)
			.mockImplementationOnce(() => Promise.resolve(fakeResponse(MIRROR_URL, streamOf([fixture]))));
		const manager = createDownloadManager({
			createZstdDecoder: () => createInlineZstdDecoder(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, fixture), wireSource(MIRROR_URL, fixture, 'glyphlet-mirror')],
				DECODE_FIXTURE_DECODED_BYTES,
				DECODE_FIXTURE_SHA256,
			),
			fetchImpl,
		});

		const result = await manager.downloadFile(input);

		expect(result).toEqual({
			provider: 'glyphlet-mirror',
			decodedBytes: DECODE_FIXTURE_DECODED_BYTES,
		});
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(input.resets).toEqual([0]);
		expect(sha256Hex(input.staged[0]!)).toBe(DECODE_FIXTURE_SHA256);
	});

	it('does not fall back after a wire verification failure', async () => {
		const fixture = readDecodeFixture();
		const tampered = new Uint8Array(fixture);

		tampered[100] = (tampered[100]! + 1) & 0xff;

		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([tampered]))));
		const manager = createDownloadManager({
			createZstdDecoder: () => createInlineZstdDecoder(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, fixture), wireSource(MIRROR_URL, fixture, 'glyphlet-mirror')],
				DECODE_FIXTURE_DECODED_BYTES,
				DECODE_FIXTURE_SHA256,
			),
			fetchImpl,
		});

		await expect(manager.downloadFile(input)).rejects.toThrow('wire verification');
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('fails after all sources fail with network errors', async () => {
		const wire = new Uint8Array(16);
		const fetchImpl = vi
			.fn()
			.mockImplementationOnce(() => Promise.reject(new TypeError('network error')))
			.mockImplementationOnce(() => Promise.reject(new TypeError('network error')));
		const manager = createDownloadManager({
			createZstdDecoder: () => recordingDecoder([]),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, wire), wireSource(MIRROR_URL, wire, 'glyphlet-mirror')],
				0,
				sha256Hex(new Uint8Array(0)),
			),
			fetchImpl,
		});

		const error = await manager.downloadFile(input).catch((caught: unknown) => caught);

		expect(isDownloadAttemptFailure(error)).toBe(true);
		expect((error as Error).message).toContain('All download sources');
	});

	it('rejects a redirect to another URL without falling back', async () => {
		const wire = new Uint8Array(16);
		const fetchImpl = vi.fn(() =>
			Promise.resolve(fakeResponse('https://evil.example.net/model.zst', streamOf([wire]))),
		);
		const manager = createDownloadManager({
			createZstdDecoder: () => recordingDecoder([]),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, wire), wireSource(MIRROR_URL, wire, 'glyphlet-mirror')],
				0,
				sha256Hex(new Uint8Array(0)),
			),
			fetchImpl,
		});

		await expect(manager.downloadFile(input)).rejects.toThrow('redirected');
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('rejects an unsupported source encoding before fetching', async () => {
		const wire = new Uint8Array(16);
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([wire]))));
		const manager = createDownloadManager({
			createZstdDecoder: () => recordingDecoder([]),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, wire, 'mozilla', 'gzip')],
				0,
				sha256Hex(new Uint8Array(0)),
			),
			fetchImpl,
		});

		await expect(manager.downloadFile(input)).rejects.toThrow('encoding "gzip" is not supported');
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('rejects a decoded size mismatch', async () => {
		const fixture = readDecodeFixture();
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		const manager = createDownloadManager({
			createZstdDecoder: () => createInlineZstdDecoder(),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, fixture)],
				DECODE_FIXTURE_DECODED_BYTES + 1,
				DECODE_FIXTURE_SHA256,
			),
			fetchImpl,
		});

		await expect(manager.downloadFile(input)).rejects.toThrow('decoded verification');
	});

	it('propagates an abort instead of falling back', async () => {
		const controller = new AbortController();
		const wire = new Uint8Array(64);
		const body = {
			getReader: () => ({
				read: async () => {
					controller.abort();

					throw new DOMException('The operation was aborted.', 'AbortError');
				},
			}),
		} as unknown as ReadableStream<Uint8Array>;

		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, body)));
		const manager = createDownloadManager({
			createZstdDecoder: () => recordingDecoder([]),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, wire), wireSource(MIRROR_URL, wire, 'glyphlet-mirror')],
				0,
				sha256Hex(new Uint8Array(0)),
			),
			fetchImpl,
			signal: controller.signal,
		});

		const error = await manager.downloadFile(input).catch((caught: unknown) => caught);

		expect((error as Error).name).toBe('AbortError');
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});
});
