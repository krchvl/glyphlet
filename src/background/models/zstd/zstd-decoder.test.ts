import { describe, expect, it, vi } from 'vitest';

import { createZstdDecoder } from './zstd-decoder';

type FakeWorker = {
	onmessage: ((event: { data: unknown }) => void) | null;
	onerror: ((event: unknown) => void) | null;
	postMessage: (message: unknown, transfer?: Transferable[]) => void;
	terminate: () => void;
	respondDecoded: (buffers: ArrayBuffer[]) => void;
	respondError: (message: string) => void;
};

type FakeWorkerHandle = {
	worker: FakeWorker;
	posted: { message: unknown; transfer: Transferable[] }[];
};

function createFakeWorker(): FakeWorkerHandle {
	const posted: { message: unknown; transfer: Transferable[] }[] = [];

	const worker: FakeWorker = {
		onmessage: null,
		onerror: null,
		postMessage: vi.fn((message: unknown, transfer?: Transferable[]) => {
			posted.push({ message, transfer: transfer ?? [] });
		}),
		terminate: vi.fn(),
		respondDecoded: (buffers: ArrayBuffer[]) => {
			worker.onmessage?.({ data: { type: 'decoded', chunks: buffers } });
		},
		respondError: (message: string) => {
			worker.onmessage?.({ data: { type: 'error', message } });
		},
	};

	return { worker, posted };
}

describe('createZstdDecoder', () => {
	it('posts a transferred copy of the chunk and resolves with decoded buffers', async () => {
		const { worker, posted } = createFakeWorker();
		const decoder = createZstdDecoder({
			createWorker: () => worker as unknown as Worker,
			maxOutputBytes: 1024,
		});

		const chunk = new Uint8Array([1, 2, 3, 4]);
		const pushPromise = decoder.push(chunk, false);

		expect(posted).toHaveLength(1);

		const request = posted[0]!.message as { type: string; chunk: ArrayBuffer; last: boolean };

		expect(request.type).toBe('push');
		expect(request.last).toBe(false);
		expect(new Uint8Array(request.chunk)).toEqual(chunk);
		expect(posted[0]!.transfer).toContain(request.chunk);

		const decoded = new Uint8Array([9, 9]).slice().buffer;

		worker.respondDecoded([decoded]);

		await expect(pushPromise).resolves.toEqual([new Uint8Array(decoded)]);
	});

	it('rejects when the worker reports an error', async () => {
		const { worker } = createFakeWorker();
		const decoder = createZstdDecoder({
			createWorker: () => worker as unknown as Worker,
			maxOutputBytes: 1024,
		});

		const pushPromise = decoder.push(new Uint8Array([1]), true);

		worker.respondError('corrupt stream');

		await expect(pushPromise).rejects.toThrow('corrupt stream');
	});

	it('rejects on an invalid worker response', async () => {
		const { worker } = createFakeWorker();
		const decoder = createZstdDecoder({
			createWorker: () => worker as unknown as Worker,
			maxOutputBytes: 1024,
		});

		const pushPromise = decoder.push(new Uint8Array([1]), false);

		worker.onmessage?.({ data: { type: 'unexpected' } });

		await expect(pushPromise).rejects.toThrow('invalid response');
	});

	it('rejects when the worker crashes', async () => {
		const { worker } = createFakeWorker();
		const decoder = createZstdDecoder({
			createWorker: () => worker as unknown as Worker,
			maxOutputBytes: 1024,
		});

		const pushPromise = decoder.push(new Uint8Array([1]), false);

		worker.onerror?.(new Event('error'));

		await expect(pushPromise).rejects.toThrow('crashed');
	});

	it('rejects an overlapping push before the previous one completes', async () => {
		const { worker } = createFakeWorker();
		const decoder = createZstdDecoder({
			createWorker: () => worker as unknown as Worker,
			maxOutputBytes: 1024,
		});

		const firstPush = decoder.push(new Uint8Array([1]), false);

		expect(() => decoder.push(new Uint8Array([2]), false)).toThrow(
			'previous decode push has not completed',
		);

		worker.respondDecoded([]);

		await firstPush;
	});

	it('does not see later mutations of the input chunk', async () => {
		const { worker, posted } = createFakeWorker();
		const decoder = createZstdDecoder({
			createWorker: () => worker as unknown as Worker,
			maxOutputBytes: 1024,
		});

		const chunk = new Uint8Array([1, 2, 3]);
		const pushPromise = decoder.push(chunk, false);

		chunk[0] = 255;

		worker.respondDecoded([]);

		await pushPromise;

		const request = posted[0]!.message as { chunk: ArrayBuffer };

		expect(new Uint8Array(request.chunk)[0]).toBe(1);
	});

	it('rejects the pending push, terminates the worker and stays destroyed', async () => {
		const { worker } = createFakeWorker();
		const decoder = createZstdDecoder({
			createWorker: () => worker as unknown as Worker,
			maxOutputBytes: 1024,
		});

		const pushPromise = decoder.push(new Uint8Array([1]), false);

		decoder.destroy();

		await expect(pushPromise).rejects.toThrow('destroyed');
		expect(worker.terminate).toHaveBeenCalledTimes(1);

		expect(() => decoder.push(new Uint8Array([2]), false)).toThrow('destroyed');

		decoder.destroy();

		expect(worker.terminate).toHaveBeenCalledTimes(1);
	});
});
