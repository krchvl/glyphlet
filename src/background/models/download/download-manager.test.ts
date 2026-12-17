import { describe, expect, it, vi } from 'vitest';

import { createDownloadManager, isDownloadAttemptFailure } from './download-manager';
import {
	createInlineZstdDecoder,
	DECODE_FIXTURE_DECODED_BYTES,
	DECODE_FIXTURE_SHA256,
	readDecodeFixture,
} from './zstd/testing';
import { ZSTD_PUSH_CHUNK_BYTES } from './zstd/zstd-decode-protocol';
import type { ZstdDecoder } from './zstd/zstd-decoder';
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
			createZstdDecoder: (maxOutputBytes: number) => createInlineZstdDecoder({ maxOutputBytes }),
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
			createZstdDecoder: (maxOutputBytes: number) => createInlineZstdDecoder({ maxOutputBytes }),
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
			createZstdDecoder: (maxOutputBytes: number) => createInlineZstdDecoder({ maxOutputBytes }),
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
			createZstdDecoder: (maxOutputBytes: number) => createInlineZstdDecoder({ maxOutputBytes }),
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
				// The schema no longer admits gzip; the downloader keeps its own runtime guard.
				[wireSource(MOZILLA_URL, wire, 'mozilla', 'gzip' as never)],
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
			createZstdDecoder: (maxOutputBytes: number) => createInlineZstdDecoder({ maxOutputBytes }),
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

	it('restarts the same source with a fresh decoder after a decode-session failure', async () => {
		const fixture = readDecodeFixture();
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		const sessionFailures = 1;
		let pushes = 0;
		const manager = createDownloadManager({
			createZstdDecoder: (maxOutputBytes) => {
				const decoder = createInlineZstdDecoder({ maxOutputBytes });
				const push = decoder.push.bind(decoder);

				decoder.push = (chunk, last, signal) => {
					pushes += 1;

					if (pushes <= sessionFailures) {
						return Promise.reject(new Error('worker exploded'));
					}

					return push(chunk, last, signal);
				};

				return decoder;
			},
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
		// The same source was attempted twice; staging was reset in between.
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		expect(input.resets).toEqual([0]);
	});

	it('fails malformed compressed data as a verification failure without restarting', async () => {
		const garbage = new Uint8Array(64);
		garbage.fill(0x5a);

		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([garbage]))));
		const manager = createDownloadManager({
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry([wireSource(MOZILLA_URL, garbage)], garbage.length, sha256Hex(garbage)),
			fetchImpl,
		});

		const error = await manager.downloadFile(input).catch((caught: unknown) => caught);

		// Malformed data is the source's fault: the attempt is not restartable
		// and re-downloading the same bytes cannot succeed.
		expect(isDownloadAttemptFailure(error)).toBe(true);
		expect((error as Error).message).toContain('malformed-data');
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('fails the file after the bounded session restarts are exhausted', async () => {
		const fixture = readDecodeFixture();
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		const manager = createDownloadManager({
			createZstdDecoder: () => {
				const decoder = createInlineZstdDecoder();

				decoder.push = () => Promise.reject(new Error('worker exploded'));

				return decoder;
			},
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

		const error = await manager.downloadFile(input).catch((caught: unknown) => caught);

		// Session failures are not the source's fault: the file fails instead of
		// falling back to the mirror.
		expect(isDownloadAttemptFailure(error)).toBe(true);
		expect((error as Error).message).toContain('Decode session');
		expect(fetchImpl).toHaveBeenCalledTimes(2);
	});

	it('aborts oversized wire streams before staging them', async () => {
		const fixture = readDecodeFixture();
		const oversized = new Uint8Array(fixture.length + 1024);
		oversized.set(fixture, 0);
		oversized[fixture.length] = 1;

		const fetchImpl = vi.fn(() =>
			Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([oversized]))),
		);
		const manager = createDownloadManager({
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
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

		// The wire size now exceeds source.sizeBytes: the attempt must fail on the
		// size limit, not on the trailing digest mismatch alone.
		await expect(manager.downloadFile(input)).rejects.toThrow('exceeded the catalog size');
	});

	it('aborts decoded output that exceeds the expected file size', async () => {
		const fixture = readDecodeFixture();
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		const manager = createDownloadManager({
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, fixture)],
				DECODE_FIXTURE_DECODED_BYTES - 1,
				DECODE_FIXTURE_SHA256,
			),
			fetchImpl,
		});

		// The worker-side budget is file.sizeBytes: the fixture decodes one byte
		// past it, which must fail the attempt as a verification failure.
		await expect(manager.downloadFile(input)).rejects.toThrow('exceeds the decoded-size limit');
	});

	it('propagates staging failures instead of falling back to another source', async () => {
		const fixture = readDecodeFixture();
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		const manager = createDownloadManager({
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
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

		// Simulate an IndexedDB quota failure inside the staging write path.
		input.onDecodedChunk = async () => {
			throw Object.assign(new Error('quota'), { code: 'quota-exceeded' });
		};

		const error = await manager.downloadFile(input).catch((caught: unknown) => caught);

		expect((error as { code?: string }).code).toBe('quota-exceeded');
		// A staging failure is not the source's fault: no fallback.
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('cancels the response stream when staging fails before the response ends', async () => {
		const wire = new Uint8Array(64);
		const cancel = vi.fn();
		const body = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(wire.subarray(0, 8));
			},
			cancel,
		});
		const fetchImpl = vi.fn(async () => fakeResponse(MOZILLA_URL, body));
		const manager = createDownloadManager({
			createZstdDecoder: () => recordingDecoder([]),
			fetchImpl: fetchImpl as unknown as typeof fetch,
			stagingChunkSize: 4,
		});
		const input = createInput({
			file: fileEntry(
				[
					wireSource(MOZILLA_URL, wire, 'mozilla', 'identity'),
					wireSource(MIRROR_URL, wire, 'glyphlet-mirror', 'identity'),
				],
				wire.length,
				sha256Hex(wire),
			),
			fetchImpl,
		});
		const failure = Object.assign(new Error('quota'), { code: 'quota-exceeded' });
		input.onDecodedChunk = async () => {
			throw failure;
		};

		await expect(manager.downloadFile(input)).rejects.toBe(failure);
		expect(cancel).toHaveBeenCalledTimes(1);
		expect(body.locked).toBe(false);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
	});

	it('cancels a rejected HTTP response before trying the next source', async () => {
		const wire = new Uint8Array(16);
		const cancel = vi.fn();
		const rejectedBody = new ReadableStream<Uint8Array>({ cancel });
		const fetchImpl = vi
			.fn()
			.mockResolvedValueOnce({
				...fakeResponse(MOZILLA_URL, rejectedBody),
				ok: false,
				status: 503,
			})
			.mockImplementationOnce(async () => {
				expect(cancel).toHaveBeenCalledTimes(1);
				expect(rejectedBody.locked).toBe(false);

				return fakeResponse(MIRROR_URL, streamOf([wire]));
			});
		const manager = createDownloadManager({
			createZstdDecoder: () => recordingDecoder([]),
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[
					wireSource(MOZILLA_URL, wire, 'mozilla', 'identity'),
					wireSource(MIRROR_URL, wire, 'glyphlet-mirror', 'identity'),
				],
				wire.length,
				sha256Hex(wire),
			),
			fetchImpl,
		});

		await expect(manager.downloadFile(input)).resolves.toEqual({
			provider: 'glyphlet-mirror',
			decodedBytes: wire.length,
		});
		expect(fetchImpl).toHaveBeenCalledTimes(2);
	});

	it('rejects a push that is pending when the download is cancelled', async () => {
		const fixture = readDecodeFixture();
		const controller = new AbortController();
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([fixture]))));
		let pushes = 0;
		const manager = createDownloadManager({
			createZstdDecoder: (maxOutputBytes) => {
				const decoder = createInlineZstdDecoder({ maxOutputBytes });
				const push = decoder.push.bind(decoder);

				// Hold the first push pending until the download is cancelled.
				decoder.push = (chunk, last, signal) => {
					pushes += 1;

					if (pushes === 1) {
						return new Promise((_, reject) => {
							controller.signal.addEventListener('abort', () => {
								reject(new DOMException('The operation was aborted.', 'AbortError'));
							});
						}) as ReturnType<typeof push>;
					}

					return push(chunk, last, signal);
				};

				return decoder;
			},
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, fixture)],
				DECODE_FIXTURE_DECODED_BYTES,
				DECODE_FIXTURE_SHA256,
			),
			fetchImpl,
			signal: controller.signal,
		});

		const download = manager.downloadFile(input).catch((caught: unknown) => caught);
		await new Promise((resolve) => setTimeout(resolve, 50));
		controller.abort();

		const error = await download;

		expect((error as Error).name).toBe('AbortError');
	});

	it('does not create a decoder for identity sources', async () => {
		const wire = new Uint8Array(64);
		const fetchImpl = vi.fn(() => Promise.resolve(fakeResponse(MOZILLA_URL, streamOf([wire]))));
		let decodersCreated = 0;
		const manager = createDownloadManager({
			createZstdDecoder: (maxOutputBytes) => {
				decodersCreated += 1;

				return createInlineZstdDecoder({ maxOutputBytes });
			},
			fetchImpl: fetchImpl as unknown as typeof fetch,
		});
		const input = createInput({
			file: fileEntry(
				[wireSource(MOZILLA_URL, wire, 'mozilla', 'identity')],
				wire.length,
				sha256Hex(wire),
			),
			fetchImpl,
		});

		const result = await manager.downloadFile(input);

		expect(result).toEqual({ provider: 'mozilla', decodedBytes: wire.length });
		expect(decodersCreated).toBe(0);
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
