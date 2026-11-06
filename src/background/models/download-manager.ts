import { createSha256 } from '@/models/sha256';
import type { DownloadSourceProvider, ModelFileEntry } from '@/models/types';
import { isProtocolError } from '@/engine/errors';

import { ZSTD_PUSH_CHUNK_BYTES } from './zstd-decode-protocol';
import type { ZstdDecoder } from './zstd-decoder';

export const DEFAULT_STAGING_CHUNK_BYTES = 4 * 1024 * 1024;

// A failed attempt either hit the network (the next catalog source may be tried) or
// produced data that failed verification (accepting it from another source is
// forbidden by models.md §5.4, so the whole file fails).
export type DownloadAttemptFailure = Error & { kind: 'network' | 'verification' };

export function createDownloadAttemptFailure(
	kind: 'network' | 'verification',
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

	return kind === 'network' || kind === 'verification';
}

export function isAbortError(value: unknown): boolean {
	return typeof value === 'object' && value !== null && (value as Error).name === 'AbortError';
}

export type DownloadFileInput = {
	fileId: string;
	file: ModelFileEntry;
	signal: AbortSignal;
	onDecodedChunk: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>;
	// Called before every attempt after the first one so that partial staging data of
	// the previous attempt can be dropped together with the chunk index counter.
	onStagingReset: () => Promise<void>;
};

export type DownloadFileResult = {
	provider: DownloadSourceProvider;
	decodedBytes: number;
};

export type DownloadManagerOptions = {
	createZstdDecoder: () => ZstdDecoder;
	fetchImpl?: typeof fetch;
	stagingChunkSize?: number;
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

	async function runAttempt(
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
		const decoder = options.createZstdDecoder();
		let wireBytes = 0;
		let decodedBytes = 0;

		try {
			if (source.encoding !== 'zstd' && source.encoding !== 'identity') {
				throw createDownloadAttemptFailure(
					'verification',
					`Download source encoding "${source.encoding}" is not supported.`,
				);
			}

			const response = await fetchImpl(source.url, { redirect: 'error', signal });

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

			if (!response.body) {
				throw createDownloadAttemptFailure('network', `Download from "${source.url}" has no body.`);
			}

			const reader = response.body.getReader();

			for (;;) {
				const { done, value } = await reader.read();

				if (done) {
					break;
				}

				signal.throwIfAborted();
				wireHasher.update(value);
				wireBytes += value.length;

				if (source.encoding === 'identity') {
					decodedHasher.update(value);
					decodedBytes += value.length;

					await accumulator.push([value]);

					continue;
				}

				for (let offset = 0; offset < value.length; offset += ZSTD_PUSH_CHUNK_BYTES) {
					const end = Math.min(offset + ZSTD_PUSH_CHUNK_BYTES, value.length);
					const piece = value.subarray(offset, end);

					const decoded = await decoder.push(piece, false);

					for (const part of decoded) {
						decodedHasher.update(part);
						decodedBytes += part.length;
					}

					await accumulator.push(decoded);
				}
			}

			// The frame is finalized with an empty final push so that a truncated zstd
			// stream fails here instead of silently staging incomplete output.
			if (source.encoding === 'zstd') {
				const decodedTail = await decoder.push(new Uint8Array(0), true);

				for (const part of decodedTail) {
					decodedHasher.update(part);
					decodedBytes += part.length;
				}

				await accumulator.push(decodedTail);
			}

			await accumulator.flush();
		} finally {
			decoder.destroy();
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

		for (const [index, source] of input.file.sources.entries()) {
			if (index > 0) {
				await input.onStagingReset();
			}

			try {
				return await runAttempt(input, source, allowedHosts);
			} catch (error) {
				if (isAbortError(error)) {
					throw error;
				}

				if (isDownloadAttemptFailure(error) && error.kind === 'verification') {
					throw error;
				}

				// Relay decode failures arrive as ProtocolErrors, not Errors: they
				// describe the file, not the network, and must not trigger fallback.
				if (isProtocolError(error)) {
					if (error.code === 'MODEL_VERIFICATION_FAILED') {
						throw createDownloadAttemptFailure('verification', error.message);
					}

					lastNetworkError = new Error(`${error.code}: ${error.message}`);
				} else {
					lastNetworkError = error instanceof Error ? error : new Error(String(error));
				}
			}
		}

		throw createDownloadAttemptFailure(
			'network',
			`All download sources for file "${input.fileId}" failed.` +
				(lastNetworkError ? ` Last error: ${lastNetworkError.message}` : ''),
		);
	}

	return { downloadFile };
}
