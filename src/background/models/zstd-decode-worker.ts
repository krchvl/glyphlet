import { createZstdPushHandler } from './zstd-decode-worker-core';
import { isZstdDecodeWorkerRequest, toStandaloneArrayBuffer } from './zstd-decode-protocol';
import type { ZstdDecodeWorkerResponse } from './zstd-decode-protocol';

type WorkerSelf = {
	onmessage: ((event: { data: unknown }) => void) | null;
	postMessage: (message: ZstdDecodeWorkerResponse, transfer?: Transferable[]) => void;
};

const workerSelf = self as unknown as WorkerSelf;

let maxDecodedBytes: number | undefined;

const handlePush = createZstdPushHandler({
	onDecoded: (chunks) => {
		const buffers = chunks.map(toStandaloneArrayBuffer);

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

	maxDecodedBytes ??= data.maxDecodedBytes;

	if (data.maxDecodedBytes !== maxDecodedBytes) {
		workerSelf.postMessage({
			type: 'error',
			message: 'The decoded-output limit changed mid-stream.',
		});

		return;
	}

	handlePush(new Uint8Array(data.chunk), data.last);
};
