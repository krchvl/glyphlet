import { createZstdPushHandler } from './zstd-decode-worker-core';
import { isZstdDecodeWorkerRequest } from './zstd-decode-protocol';
import type { ZstdDecodeWorkerResponse } from './zstd-decode-protocol';

type WorkerSelf = {
	onmessage: ((event: { data: unknown }) => void) | null;
	postMessage: (message: ZstdDecodeWorkerResponse, transfer?: Transferable[]) => void;
};

// Decoded buffers may already be exact-size standalone buffers; reuse them for the
// transfer list instead of copying again, and copy only when a view is a slice.
function toTransferable(view: Uint8Array<ArrayBuffer>): ArrayBuffer {
	if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) {
		return view.buffer;
	}

	return view.slice().buffer;
}

const workerSelf = self as unknown as WorkerSelf;

const handlePush = createZstdPushHandler({
	onDecoded: (chunks) => {
		const buffers = chunks.map(toTransferable);

		workerSelf.postMessage({ type: 'decoded', chunks: buffers }, buffers);
	},
	onError: (message) => {
		workerSelf.postMessage({ type: 'error', message });
	},
});

workerSelf.onmessage = (event) => {
	const data: unknown = event.data;

	if (!isZstdDecodeWorkerRequest(data)) {
		workerSelf.postMessage({ type: 'error', message: 'Invalid decode request.' });

		return;
	}

	handlePush(new Uint8Array(data.chunk), data.last);
};
