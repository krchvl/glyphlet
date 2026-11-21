// Chunk boundaries for feeding the decode worker: small enough to keep transfer
// messages bounded, large enough to avoid per-message overhead dominating the
// pipeline. The download loop must stage the previous output before the next push.
export const ZSTD_PUSH_CHUNK_BYTES = 64 * 1024;

export type ZstdDecodeWorkerRequest = {
	type: 'push';
	chunk: ArrayBuffer;
	last: boolean;
	// Cumulative decoded-output budget for the stream; the worker fails the
	// decoder once its total output would exceed it (decompression-bomb guard).
	maxDecodedBytes: number;
};

export type ZstdDecodeWorkerResponse =
	{ type: 'decoded'; chunks: ArrayBuffer[] } | { type: 'error'; message: string };

// Worker output and relay responses may already be exact-size standalone
// buffers; reuse the backing buffer when a view covers it whole, and copy only
// when it is a slice of a larger buffer.
export function toStandaloneArrayBuffer(view: Uint8Array<ArrayBuffer>): ArrayBuffer {
	if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) {
		return view.buffer;
	}

	return view.slice().buffer;
}

export function isZstdDecodeWorkerRequest(value: unknown): value is ZstdDecodeWorkerRequest {
	if (typeof value !== 'object' || value === null) {
		return false;
	}

	const request = value as Partial<ZstdDecodeWorkerRequest>;

	return (
		request.type === 'push' &&
		request.chunk instanceof ArrayBuffer &&
		typeof request.last === 'boolean' &&
		typeof request.maxDecodedBytes === 'number' &&
		Number.isSafeInteger(request.maxDecodedBytes) &&
		request.maxDecodedBytes > 0
	);
}

export function isZstdDecodeWorkerResponse(value: unknown): value is ZstdDecodeWorkerResponse {
	if (typeof value !== 'object' || value === null) {
		return false;
	}

	const response = value as Partial<ZstdDecodeWorkerResponse>;

	if (response.type === 'decoded') {
		return (
			Array.isArray(response.chunks) &&
			response.chunks.every((chunk) => chunk instanceof ArrayBuffer)
		);
	}

	return response.type === 'error' && typeof response.message === 'string';
}

// Stable message for the worker-side decoded-output limit: the download
// pipeline distinguishes this verification failure from a dead decode session.
// Prefix for decode errors caused by the compressed data itself (malformed
// stream): the download pipeline classifies them as verification failures and
// stops restarting the attempt, unlike dead-session errors.
export const ZSTD_MALFORMED_DATA_PREFIX = 'zstd-malformed-data: ';

export const ZSTD_OUTPUT_LIMIT_MESSAGE =
	'Decoded output exceeds the decoded-size limit of this stream.';

export function encodeBase64(bytes: Uint8Array): string {
	let binary = '';

	for (let offset = 0; offset < bytes.length; offset += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
	}

	return btoa(binary);
}

export function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);

	for (let index = 0; index < binary.length; index += 1) {
		bytes[index] = binary.charCodeAt(index);
	}

	return bytes;
}
