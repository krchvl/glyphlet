// Chunk boundaries for feeding the decode worker: small enough to keep transfer
// messages bounded, large enough to avoid per-message overhead dominating the
// pipeline. The download loop must stage the previous output before the next push.
export const ZSTD_PUSH_CHUNK_BYTES = 64 * 1024;

export type ZstdDecodeWorkerRequest = {
	type: 'push';
	chunk: ArrayBuffer;
	last: boolean;
};

export type ZstdDecodeWorkerResponse =
	{ type: 'decoded'; chunks: ArrayBuffer[] } | { type: 'error'; message: string };

export function isZstdDecodeWorkerRequest(value: unknown): value is ZstdDecodeWorkerRequest {
	if (typeof value !== 'object' || value === null) {
		return false;
	}

	const request = value as Partial<ZstdDecodeWorkerRequest>;

	return (
		request.type === 'push' &&
		request.chunk instanceof ArrayBuffer &&
		typeof request.last === 'boolean'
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
