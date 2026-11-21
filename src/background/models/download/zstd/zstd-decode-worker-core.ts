import { Decompress } from 'fzstd';

import { ZSTD_MALFORMED_DATA_PREFIX, ZSTD_OUTPUT_LIMIT_MESSAGE } from './zstd-decode-protocol';

export type ZstdDecodeSink = {
	onDecoded: (chunks: Uint8Array<ArrayBuffer>[]) => void;
	onError: (message: string) => void;
};

export type ZstdPushHandler = (chunk: Uint8Array, last: boolean) => void;

// Drives one fzstd.Decompress stream across successive compressed chunks. fzstd
// pushes are synchronous, so every push emits exactly one sink call: all decoded
// output on success, or a single error once the stream is known to be broken.
// maxOutputBytes bounds the cumulative decoded size: a decompression-bomb or an
// oversized stream fails the decoder instead of exhausting memory.
export function createZstdPushHandler(
	sink: ZstdDecodeSink,
	maxOutputBytes?: number,
): ZstdPushHandler {
	let decoded: Uint8Array<ArrayBuffer>[] = [];
	let failed = false;
	let totalOutput = 0;

	const stream = new Decompress((output) => {
		// fzstd allocates regular ArrayBuffers for its output; the library types only
		// promise the generic view, so the boundary is narrowed once here.
		const view = output as Uint8Array<ArrayBuffer>;

		if (maxOutputBytes !== undefined) {
			totalOutput += view.length;

			if (totalOutput > maxOutputBytes) {
				throw new Error(ZSTD_OUTPUT_LIMIT_MESSAGE);
			}
		}

		decoded.push(view);
	});

	return (chunk, last) => {
		if (failed) {
			sink.onError('The zstd stream has already failed.');

			return;
		}

		decoded = [];

		try {
			stream.push(chunk, last);
		} catch (error) {
			failed = true;

			// The output-limit guard rethrows its own exact message; anything
			// else coming out of the stream is malformed compressed data.
			const raw = error instanceof Error ? error.message : String(error);
			const message =
				raw === ZSTD_OUTPUT_LIMIT_MESSAGE ? raw : `${ZSTD_MALFORMED_DATA_PREFIX}${raw}`;

			sink.onError(message);

			return;
		}

		sink.onDecoded(decoded);
	};
}
