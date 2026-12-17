import { isProtocolError } from '@/shared/messaging/protocol';
import { createSha256 } from '@/models/sha256';
import type { DownloadSourceProvider, ModelFileEntry } from '@/models/types';
import { isStorageError } from '@/background/storage/storage-errors';

import {
	ZSTD_MALFORMED_DATA_PREFIX,
	ZSTD_OUTPUT_LIMIT_MESSAGE,
	ZSTD_PUSH_CHUNK_BYTES,
} from './zstd/zstd-decode-protocol';
import type { ZstdDecoder } from './zstd/zstd-decoder';

export const DEFAULT_STAGING_CHUNK_BYTES = 4 * 1024 * 1024;

// Failure taxonomy for one download attempt:
// - `network`: fetch or body-read failure; the next catalog source may be tried.
// - `verification`: data failed wire/decoded checks; accepting it from another
//   source is forbidden by models.md §5.4, so the whole file fails.
// - `session`: the decode session died (worker error, lost relay response,
//   timeout); the file restarts from scratch with a fresh decoder, bounded.
// Storage (IndexedDB) errors are never classified here: they propagate to
// ModelManager unchanged, because switching sources cannot fix a quota problem.
export type DownloadAttemptFailure = Error & { kind: 'network' | 'verification' | 'session' };

export function createDownloadAttemptFailure(
	kind: 'network' | 'verification' | 'session',
	message: string,
): DownloadAttemptFailure {
	const error = new Error(message) as DownloadAttemptFailure;

	error.kind = kind;

	return error;
}

export function isDownloadAttemptFailure(value: unknown): value is DownloadAttemptFailure {
	if (!(value instanceof Error)) {
		return false;
	}

	const kind = (value as DownloadAttemptFailure).kind;

	return kind === 'network' || kind === 'verification' || kind === 'session';
}

export function isAbortError(value: unknown): boolean {
	return typeof value === 'object' && value !== null && (value as Error).name === 'AbortError';
}

export type DownloadFileInput = {
	fileId: string;
	file: ModelFileEntry;
	signal: AbortSignal;
	onDecodedChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>;
	// Called before every attempt after the first one (source switch or session
	// restart) so that partial staging data of the previous attempt can be
	// dropped together with the chunk index counter.
	onStagingReset: () => Promise<void>;
};

export type DownloadFileResult = {
	provider: DownloadSourceProvider;
	decodedBytes: number;
};

export type DownloadManagerOptions = {
	// One decoder per file attempt; the budget bounds the decoded output of the
	// whole stream and is enforced inside the decode worker.
	createZstdDecoder: (maxOutputBytes: number) => ZstdDecoder;
	fetchImpl?: typeof fetch;
	stagingChunkSize?: number;
	// Bounded restarts of one source after a decode-session failure.
	maxSessionRestartsPerSource?: number;
};

export type DownloadManager = {
	downloadFile: (input: DownloadFileInput) => Promise<DownloadFileResult>;
};

function httpsUrl(rawUrl: string): URL | null {
	let parsed: URL;

	try {
		parsed = new URL(rawUrl);
	} catch {
		return null;
	}

	return parsed.protocol === 'https:' ? parsed : null;
}

class StagingAccumulator {
	private pending: Uint8Array<ArrayBuffer>[] = [];
	private pendingBytes = 0;

	constructor(
		private readonly chunkSize: number,
		private readonly onDecodedChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>,
	) {}

	async push(parts: readonly Uint8Array<ArrayBuffer>[]): Promise<void> {
		for (const part of parts) {
			this.pending.push(part);
			this.pendingBytes += part.length;
		}

		while (this.pendingBytes >= this.chunkSize) {
			await this.emit(this.chunkSize);
		}
	}

	async flush(): Promise<void> {
		if (this.pendingBytes > 0) {
			await this.emit(this.pendingBytes);
		}
	}

	private async emit(size: number): Promise<void> {
		const assembled = new Uint8Array(size);
		let remaining = size;

		while (remaining > 0) {
			const part = this.pending[0]!;

			if (part.length <= remaining) {
				assembled.set(part, size - remaining);
				this.pending.shift();
				remaining -= part.length;
			} else {
				assembled.set(part.subarray(0, remaining), size - remaining);
				this.pending[0] = part.subarray(remaining) as Uint8Array<ArrayBuffer>;
				remaining = 0;
			}
		}

		this.pendingBytes -= size;

		await this.onDecodedChunk(assembled);
	}
}

export function createDownloadManager(options: DownloadManagerOptions): DownloadManager {
	const fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
	const stagingChunkSize = options.stagingChunkSize ?? DEFAULT_STAGING_CHUNK_BYTES;
	const maxSessionRestarts = options.maxSessionRestartsPerSource ?? 1;

	async function streamIntoStaging(
		input: DownloadFileInput,
		source: ModelFileEntry['sources'][number],
		allowedHosts: ReadonlySet<string>,
	): Promise<DownloadFileResult> {
		const { file, signal } = input;

		const requestUrl = httpsUrl(source.url);

		if (!requestUrl || !allowedHosts.has(requestUrl.hostname)) {
			throw createDownloadAttemptFailure(
				'verification',
				`Download URL "${source.url}" is not an HTTPS URL on an allowed host.`,
			);
		}

		const decodedHasher = createSha256();
		const wireHasher = createSha256();
		const accumulator = new StagingAccumulator(stagingChunkSize, input.onDecodedChunk);
		let wireBytes = 0;
		let decodedBytes = 0;
		let responseReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
		// Created only for compressed sources: identity files need no decoder, and
		// the (per-attempt) decode worker must not be spawned for them.
		const decoder = source.encoding === 'zstd' ? options.createZstdDecoder(file.sizeBytes) : null;

		try {
			if (source.encoding !== 'zstd' && source.encoding !== 'identity') {
				throw createDownloadAttemptFailure(
					'verification',
					`Download source encoding "${source.encoding}" is not supported.`,
				);
			}

			const response = await fetchImpl(source.url, { redirect: 'error', signal });
			const reader = response.body?.getReader() ?? null;
			responseReader = reader;

			if (!response.ok) {
				throw createDownloadAttemptFailure(
					'network',
					`Download from "${source.url}" failed with status ${response.status}.`,
				);
			}

			if (response.url !== source.url) {
				throw createDownloadAttemptFailure(
					'verification',
					`Download from "${source.url}" was redirected to "${response.url}".`,
				);
			}

			if (!reader) {
				throw createDownloadAttemptFailure('network', `Download from "${source.url}" has no body.`);
			}

			// Fails the attempt and releases the connection as soon as the stream
			// overshoots the trusted catalog sizes: nothing oversized is ever staged.
			const failOversize = async (message: string): Promise<never> => {
				await reader.cancel().catch(() => {});

				throw createDownloadAttemptFailure('verification', message);
			};

			const decodePiece = async (
				piece: Uint8Array,
				last: boolean,
			): Promise<Uint8Array<ArrayBuffer>[]> => {
				try {
					return await decoder!.push(piece, last, signal);
				} catch (error) {
					await reader.cancel().catch(() => {});

					// The worker-side decoded-size limit and malformed compressed
					// data are verification failures: restarting the attempt would
					// re-download the same bytes, so the attempt is not restartable.
					const message = error instanceof Error ? error.message : String(error);

					if (
						message === ZSTD_OUTPUT_LIMIT_MESSAGE ||
						message.startsWith(ZSTD_MALFORMED_DATA_PREFIX)
					) {
						throw createDownloadAttemptFailure('verification', message);
					}

					// A failed push kills the decode session (worker error, lost relay
					// response, abort): the attempt is restartable, the session is not.
					throw createDownloadAttemptFailure(
						'session',
						`Decode session failed while downloading "${input.fileId}": ${describeError(error)}`,
					);
				}
			};

			for (;;) {
				const { done, value } = await reader.read();

				if (done) {
					break;
				}

				signal.throwIfAborted();

				if (wireBytes + value.length > source.sizeBytes) {
					await failOversize(
						`Compressed download from "${source.url}" exceeded the catalog size ${source.sizeBytes}.`,
					);
				}

				wireHasher.update(value);
				wireBytes += value.length;

				if (source.encoding === 'identity') {
					if (decodedBytes + value.length > file.sizeBytes) {
						await failOversize(
							`Downloaded file "${input.fileId}" exceeded the catalog size ${file.sizeBytes}.`,
						);
					}

					decodedHasher.update(value);
					decodedBytes += value.length;

					await accumulator.push([value]);

					continue;
				}

				for (let offset = 0; offset < value.length; offset += ZSTD_PUSH_CHUNK_BYTES) {
					const end = Math.min(offset + ZSTD_PUSH_CHUNK_BYTES, value.length);
					const piece = value.subarray(offset, end);

					const decoded = await decodePiece(piece, false);

					for (const part of decoded) {
						if (decodedBytes + part.length > file.sizeBytes) {
							await failOversize(
								`Downloaded file "${input.fileId}" exceeded the catalog size ${file.sizeBytes}.`,
							);
						}

						decodedHasher.update(part);
						decodedBytes += part.length;
					}

					await accumulator.push(decoded);
				}
			}

			// The frame is finalized with an empty final push so that a truncated zstd
			// stream fails here instead of silently staging incomplete output.
			if (source.encoding === 'zstd') {
				const decodedTail = await decodePiece(new Uint8Array(0), true);

				for (const part of decodedTail) {
					if (decodedBytes + part.length > file.sizeBytes) {
						await failOversize(
							`Downloaded file "${input.fileId}" exceeded the catalog size ${file.sizeBytes}.`,
						);
					}

					decodedHasher.update(part);
					decodedBytes += part.length;
				}

				await accumulator.push(decodedTail);
			}

			await accumulator.flush();
		} finally {
			decoder?.destroy();

			if (responseReader) {
				await responseReader.cancel().catch(() => undefined);
				responseReader.releaseLock();
			}
		}

		if (wireBytes !== source.sizeBytes || wireHasher.digestHex() !== source.sha256) {
			throw createDownloadAttemptFailure(
				'verification',
				`Compressed download from "${source.url}" failed the wire verification.`,
			);
		}

		if (decodedBytes !== file.sizeBytes || decodedHasher.digestHex() !== file.sha256) {
			throw createDownloadAttemptFailure(
				'verification',
				`Downloaded file "${input.fileId}" failed the decoded verification.`,
			);
		}

		return { provider: source.provider, decodedBytes };
	}

	async function downloadFile(input: DownloadFileInput): Promise<DownloadFileResult> {
		const allowedHosts = new Set(
			input.file.sources
				.map((source) => httpsUrl(source.url)?.hostname)
				.filter((host): host is string => host !== undefined),
		);

		let lastNetworkError: Error | null = null;

		let first = true;

		for (const source of input.file.sources) {
			if (!first) {
				await input.onStagingReset();
			}

			first = false;

			// A decode-session failure restarts the same source from scratch with a
			// fresh decoder (bounded): the bytes received were valid, the stream
			// state is what died.
			for (let attempt = 0; attempt <= maxSessionRestarts; attempt += 1) {
				if (attempt > 0) {
					await input.onStagingReset();
				}

				try {
					return await streamIntoStaging(input, source, allowedHosts);
				} catch (error) {
					if (isAbortError(error) || input.signal.aborted) {
						// A cancellation must never be reclassified as a network or
						// verification problem.
						throw isAbortError(error)
							? error
							: new DOMException('The operation was aborted.', 'AbortError');
					}

					if (isStorageError(error)) {
						// Staging failures (quota, IO) are independent of the source:
						// neither a source switch nor an attempt restart can fix them.
						throw error;
					}

					if (isDownloadAttemptFailure(error) && error.kind === 'verification') {
						throw error;
					}

					if (isDownloadAttemptFailure(error) && error.kind === 'session') {
						if (attempt < maxSessionRestarts) {
							continue;
						}

						// Restarts are exhausted for this source; the failure is not the
						// source's fault, so the whole file fails instead of falling back.
						throw createDownloadAttemptFailure(
							'verification',
							`Decode session for "${input.fileId}" failed after ${maxSessionRestarts + 1} attempts. ${error.message}`,
						);
					}

					// Relay decode failures arrive as ProtocolErrors: they describe the
					// data, not the network, and must not trigger a source fallback.
					if (isProtocolError(error)) {
						if (error.code === 'MODEL_VERIFICATION_FAILED') {
							throw createDownloadAttemptFailure('verification', error.message);
						}

						lastNetworkError = new Error(`${error.code}: ${error.message}`);
					} else {
						lastNetworkError = error instanceof Error ? error : new Error(String(error));
					}

					break;
				}
			}
		}

		throw createDownloadAttemptFailure(
			'network',
			`All download sources for file "${input.fileId}" failed.` +
				(lastNetworkError ? ` Last error: ${lastNetworkError.message}` : ''),
		);
	}

	function describeError(error: unknown): string {
		return error instanceof Error ? error.message : String(error);
	}

	return { downloadFile };
}
