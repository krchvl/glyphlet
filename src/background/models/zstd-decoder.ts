import { isZstdDecodeWorkerResponse } from './zstd-decode-protocol';
import type { ZstdDecodeWorkerRequest } from './zstd-decode-protocol';

export type ZstdDecoder = {
	push: (chunk: Uint8Array, last: boolean) => Promise<Uint8Array<ArrayBuffer>[]>;
	destroy: () => void;
};

export type ZstdDecoderOptions = {
	createWorker: () => Worker;
};

type PendingPush = {
	resolve: (chunks: Uint8Array<ArrayBuffer>[]) => void;
	reject: (error: Error) => void;
};

// Host side of the decode worker. One push is in flight at a time: the caller must
// stage the returned output before requesting more, which is what keeps decoded
// bytes from accumulating in memory.
export function createZstdDecoder(options: ZstdDecoderOptions): ZstdDecoder {
	const worker = options.createWorker();
	let pending: PendingPush | null = null;
	let destroyed = false;

	function settlePending(settle: (current: PendingPush) => void): void {
		const current = pending;

		pending = null;

		if (current) {
			settle(current);
		}
	}

	function failPending(message: string): void {
		settlePending((current) => {
			current.reject(new Error(message));
		});
	}

	worker.onmessage = (event: MessageEvent) => {
		const data: unknown = event.data;

		if (!isZstdDecodeWorkerResponse(data)) {
			failPending('The decode worker returned an invalid response.');

			return;
		}

		if (data.type === 'decoded') {
			settlePending((current) => {
				current.resolve(data.chunks.map((buffer) => new Uint8Array<ArrayBuffer>(buffer)));
			});

			return;
		}

		failPending(data.message);
	};

	worker.onerror = () => {
		failPending('The decode worker crashed.');
	};

	function push(chunk: Uint8Array, last: boolean): Promise<Uint8Array<ArrayBuffer>[]> {
		if (destroyed) {
			throw new Error('The zstd decoder has been destroyed.');
		}

		if (pending) {
			throw new Error('The previous decode push has not completed yet.');
		}

		const buffer = chunk.slice().buffer;

		const promise = new Promise<Uint8Array<ArrayBuffer>[]>((resolve, reject) => {
			pending = { resolve, reject };
		});

		const request: ZstdDecodeWorkerRequest = { type: 'push', chunk: buffer, last };

		worker.postMessage(request, [buffer]);

		return promise;
	}

	function destroy(): void {
		if (destroyed) {
			return;
		}

		destroyed = true;
		failPending('The zstd decoder has been destroyed.');
		worker.terminate();
	}

	return { push, destroy };
}
