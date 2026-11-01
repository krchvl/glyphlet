import { BergamotWorkerController } from './engine-worker';
import type { WorkerOutboundMessage } from '@/engine/protocol';

type WorkerSelf = {
	onmessage: ((event: { data: unknown }) => void) | null;
	postMessage: (message: WorkerOutboundMessage) => void;
};

const workerSelf = self as unknown as WorkerSelf;

const controller = new BergamotWorkerController({
	postMessage: (message) => workerSelf.postMessage(message),
});

workerSelf.onmessage = (event) => {
	controller.handleMessage(event.data);
};
