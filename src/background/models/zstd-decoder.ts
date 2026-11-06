import { isZstdDecodeWorkerResponse } from './zstd-decode-protocol';
import type { ZstdDecodeWorkerRequest } from './zstd-decode-protocol';

export type ZstdDecoder = {
	// A failed push kills the session: the stream state is unknown and the decoder
	// must be destroyed; callers restart the file with a fresh decoder.
	push: (
		chunk: Uint8Array,
		last: boolean,
		signal?: AbortSignal,
	) => Promise<Uint8Array<ArrayBuffer>[]>;
	destroy: () => void;
};

export type ZstdDecoderOptions = {
	createWorker: () => Worker;
	// Cumulative decoded-output budget enforced inside the worker (the caller
	// always knows the expected file size).
	maxOutputBytes: number;
};

type PendingPush = {
	resolve: (chunks: Uint8Array<ArrayBuffer>[]) => void;
	reject: (error: Error) => void;
};

function abortError(): Error {
	return new DOMException('The operation was aborted.', 'AbortError');
}

// Worker-hosted decoder. One push is in flight at a time: the caller must stage
// the returned output before requesting more, which is what keeps decoded bytes
// from accumulating in memory. An aborted push kills the session.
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

	function onAbort(): void {
		if (destroyed) {
			return;
		}

		destroyed = true;
		settlePending((current) => {
			current.reject(abortError());
		});
		worker.terminate();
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

	function push(
		chunk: Uint8Array,
		last: boolean,
		signal?: AbortSignal,
	): Promise<Uint8Array<ArrayBuffer>[]> {
		if (destroyed) {
			throw new Error('The zstd decoder has been destroyed.');
		}

		if (pending) {
			throw new Error('The previous decode push has not completed yet.');
		}

		if (signal?.aborted) {
			throw abortError();
		}

		const buffer = chunk.slice().buffer;

		const promise = new Promise<Uint8Array<ArrayBuffer>[]>((resolve, reject) => {
			pending = { resolve, reject };
		});

		const removeAbortListener = signal
			? (() => {
					const onSignalAbort = () => onAbort();
					signal.addEventListener('abort', onSignalAbort, { once: true });

					return () => signal.removeEventListener('abort', onSignalAbort);
				})()
			: null;

		const request: ZstdDecodeWorkerRequest = {
			type: 'push',
			chunk: buffer,
			last,
			maxDecodedBytes: options.maxOutputBytes,
		};

		worker.postMessage(request, [buffer]);

		// The abort listener must not accumulate across thousands of pushes: it is
		// removed as soon as this push settles. An abort after completion still
		// kills the session, which is correct for a cancelled download.
		return signal ? promise.finally(() => removeAbortListener?.()) : promise;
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
