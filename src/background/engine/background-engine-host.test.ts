import { describe, expect, it } from 'vitest';

import { createBackgroundEngineHost } from './background-engine-host';
import type { WorkerOutboundMessage } from '@/engine/protocol';

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

type SentMessage = {
	type: string;
	requestId: string;
	payload: unknown;
};

class FakeWorker {
	onmessage: ((event: MessageEvent<WorkerOutboundMessage>) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	onmessageerror: ((event: MessageEvent) => void) | null = null;
	sentMessages: SentMessage[] = [];

	postMessage(message: unknown): void {
		this.sentMessages.push(message as SentMessage);
	}

	terminate(): void {}

	addEventListener(): void {}
	removeEventListener(): void {}
	dispatchEvent(): boolean {
		return true;
	}

	emitResponse(requestType: string, requestId: string, result: unknown): void {
		this.onmessage?.({
			data: { type: 'response', requestId, requestType, result },
		} as MessageEvent<WorkerOutboundMessage>);
	}

	lastRequestIdOfType(type: string): string | null {
		for (let index = this.sentMessages.length - 1; index >= 0; index -= 1) {
			const message = this.sentMessages[index]!;

			if (message.type === type) {
				return message.requestId;
			}
		}

		return null;
	}
}

function succeedWorkerRequest(worker: FakeWorker, type: string, data: unknown): void {
	const requestId = worker.lastRequestIdOfType(type);

	if (!requestId) {
		throw new Error(`The ${type} request was not sent.`);
	}

	worker.emitResponse(type, requestId, { success: true, data });
}

describe('createBackgroundEngineHost', () => {
	it('wires a model file reader so loadModel reaches the worker', async () => {
		const worker = new FakeWorker();
		const host = createBackgroundEngineHost({
			workerFactory: () => worker as unknown as Worker,
			readModelFiles: async () => [
				{ role: 'model', data: new ArrayBuffer(8) },
				{ role: 'lex', data: new ArrayBuffer(4) },
				{ role: 'vocab', data: new ArrayBuffer(2) },
			],
		});

		const initialize = host.initialize();
		await flushAsync();
		succeedWorkerRequest(worker, 'init', { status: 'ready' });
		await initialize;

		const load = host.loadModel({
			modelId: 'en-es',
			revision: 'rev-1',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		await flushAsync();
		succeedWorkerRequest(worker, 'unloadModel', { unloaded: false });
		await flushAsync();

		// Without the wired reader this would fail with "created without a model file
		// reader" before any worker request.
		expect(worker.sentMessages.some((message) => message.type === 'loadModel')).toBe(true);

		succeedWorkerRequest(worker, 'loadModel', { modelId: 'en-es', reused: false });
		await expect(load).resolves.toEqual({ modelId: 'en-es', reused: false });
	});

	it('falls back to the real model file reader when no override is provided', async () => {
		const worker = new FakeWorker();
		const host = createBackgroundEngineHost({
			workerFactory: () => worker as unknown as Worker,
		});

		const initialize = host.initialize();
		await flushAsync();
		succeedWorkerRequest(worker, 'init', { status: 'ready' });
		await initialize;

		const load = host.loadModel({
			modelId: 'en-es',
			revision: 'rev-1',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		// The reader runs against an empty database here, which proves it is wired:
		// the failure is the storage-level lookup, not a missing reader configuration.
		await expect(load).rejects.toMatchObject({
			code: 'MODEL_LOAD_FAILED',
			details: { modelId: 'en-es', reason: 'not-installed' },
		});
	});
});
