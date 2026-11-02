import { Decompress } from 'fzstd';

export type ZstdDecodeSink = {
	onDecoded: (chunks: Uint8Array<ArrayBuffer>[]) => void;
	onError: (message: string) => void;
};

export type ZstdPushHandler = (chunk: Uint8Array, last: boolean) => void;

// Drives one fzstd.Decompress stream across successive compressed chunks. fzstd
// pushes are synchronous, so every push emits exactly one sink call: all decoded
// output on success, or a single error once the stream is known to be broken.
export function createZstdPushHandler(sink: ZstdDecodeSink): ZstdPushHandler {
	let decoded: Uint8Array<ArrayBuffer>[] = [];
	let failed = false;

	const stream = new Decompress((output) => {
		// fzstd allocates regular ArrayBuffers for its output; the library types only
		// promise the generic view, so the boundary is narrowed once here.
		decoded.push(output as Uint8Array<ArrayBuffer>);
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
			sink.onError(error instanceof Error ? error.message : String(error));

			return;
		}

		sink.onDecoded(decoded);
	};
}
