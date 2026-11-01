import { describe, expect, it, vi } from 'vitest';
import { resolveWorkerEngineConfig } from '@/engine/protocol';
import { TranslationQueue } from './translation-queue';
import type { BatchExecutor, TranslationBatch, TranslationBatchResult } from './translation-queue';

function makeResult(text: string): TranslationBatchResult {
	return { text, sentences: [] };
}

function makePayload(segments: string[], modelIds = ['en-es']) {
	return { modelIds, segments };
}

function createDeferredExecutor(): {
	executor: BatchExecutor;
	calls: TranslationBatch[];
	next: (result: TranslationBatchResult[]) => void;
	failNext: (error: unknown) => void;
	waitForCallCount: (count: number) => Promise<void>;
} {
	const calls: TranslationBatch[] = [];
	const pending: Array<(result: TranslationBatchResult[]) => void> = [];
	const failures: unknown[] = [];

	const executor: BatchExecutor = async (batch) => {
		calls.push(batch);
		const failure = failures.shift();
		if (failure !== undefined) {
			throw failure;
		}

		return await new Promise<TranslationBatchResult[]>((resolve) => {
			pending.push(resolve);
		});
	};

	return {
		executor,
		calls,
		next: (result) => {
			const resolve = pending.shift();
			if (!resolve) {
				throw new Error('No pending executor call to resolve.');
			}
			resolve(result);
		},
		failNext: (error) => {
			failures.push(error);
		},
		waitForCallCount: async (count) => {
			await vi.waitFor(() => {
				expect(calls.length).toBe(count);
			});
		},
	};
}

function flushEventLoop() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('TranslationQueue', () => {
	it('resolves a single-batch translation with index-correlated segments', async () => {
		const deferred = createDeferredExecutor();
		const onProgress = vi.fn();
		const queue = new TranslationQueue(
			resolveWorkerEngineConfig({ batchSize: 4 }),
			deferred.executor,
			{
				onProgress,
			},
		);

		const promise = queue.submit('req-1', makePayload(['one', 'two', 'three']));
		await deferred.waitForCallCount(1);
		deferred.next([makeResult('uno'), makeResult('dos'), makeResult('tres')]);

		await expect(promise).resolves.toEqual({
			segments: [
				{ index: 0, text: 'uno', sentences: [] },
				{ index: 1, text: 'dos', sentences: [] },
				{ index: 2, text: 'tres', sentences: [] },
			],
		});
		expect(onProgress).toHaveBeenCalledWith({ requestId: 'req-1', completed: 3, total: 3 });
	});

	it('splits large requests into ordered batches and emits cumulative progress', async () => {
		const deferred = createDeferredExecutor();
		const onProgress = vi.fn();
		const queue = new TranslationQueue(
			resolveWorkerEngineConfig({ batchSize: 2 }),
			deferred.executor,
			{
				onProgress,
			},
		);

		const segments = ['a', 'b', 'c', 'd', 'e'];
		const promise = queue.submit('req-1', makePayload(segments));
		await deferred.waitForCallCount(1);
		deferred.next([makeResult('A'), makeResult('B')]);
		await deferred.waitForCallCount(2);
		deferred.next([makeResult('C'), makeResult('D')]);
		await deferred.waitForCallCount(3);
		deferred.next([makeResult('E')]);

		const result = await promise;

		expect(result.segments.map((segment) => segment.text)).toEqual(['A', 'B', 'C', 'D', 'E']);
		expect(result.segments.map((segment) => segment.index)).toEqual([0, 1, 2, 3, 4]);
		expect(deferred.calls.map((call) => call.segments)).toEqual([['a', 'b'], ['c', 'd'], ['e']]);
		expect(onProgress.mock.calls.map((call) => call[0])).toEqual([
			{ requestId: 'req-1', completed: 2, total: 5 },
			{ requestId: 'req-1', completed: 4, total: 5 },
			{ requestId: 'req-1', completed: 5, total: 5 },
		]);
	});

	it('processes submissions sequentially in FIFO order', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(resolveWorkerEngineConfig(), deferred.executor, {
			onProgress: () => {},
		});

		const first = queue.submit('req-1', makePayload(['first']));
		const second = queue.submit('req-2', makePayload(['second']));

		await deferred.waitForCallCount(1);
		expect(deferred.calls[0]?.requestId).toBe('req-1');
		deferred.next([makeResult('PRIMERO')]);

		await deferred.waitForCallCount(2);
		expect(deferred.calls[1]?.requestId).toBe('req-2');
		deferred.next([makeResult('SEGUNDO')]);

		await expect(first).resolves.toEqual({
			segments: [{ index: 0, text: 'PRIMERO', sentences: [] }],
		});
		await expect(second).resolves.toEqual({
			segments: [{ index: 0, text: 'SEGUNDO', sentences: [] }],
		});
	});

	it('rejects with QUEUE_FULL when the pending capacity is reached', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(
			resolveWorkerEngineConfig({ queueCapacity: 1 }),
			deferred.executor,
			{
				onProgress: () => {},
			},
		);

		const first = queue.submit('req-1', makePayload(['first']));
		const second = queue.submit('req-2', makePayload(['second']));
		const third = queue.submit('req-3', makePayload(['third']));

		await expect(third).rejects.toMatchObject({ code: 'QUEUE_FULL' });

		await deferred.waitForCallCount(1);
		deferred.next([makeResult('uno')]);
		await first;

		await deferred.waitForCallCount(2);
		deferred.next([makeResult('dos')]);
		await second;
	});

	it('rejects duplicate requestId while queued or active', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(resolveWorkerEngineConfig(), deferred.executor, {
			onProgress: () => {},
		});

		const first = queue.submit('req-1', makePayload(['first']));
		await expect(queue.submit('req-1', makePayload(['duplicate']))).rejects.toMatchObject({
			code: 'INVALID_PAYLOAD',
		});

		await deferred.waitForCallCount(1);
		deferred.next([makeResult('uno')]);
		await first;

		const again = queue.submit('req-1', makePayload(['again']));
		await deferred.waitForCallCount(2);
		deferred.next([makeResult('otra vez')]);
		await expect(again).resolves.toEqual({
			segments: [{ index: 0, text: 'otra vez', sentences: [] }],
		});
	});

	it('cancels a queued request before execution starts', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(resolveWorkerEngineConfig(), deferred.executor, {
			onProgress: () => {},
		});

		const first = queue.submit('req-1', makePayload(['first']));
		const second = queue.submit('req-2', makePayload(['second']));

		expect(queue.cancel('req-2')).toBe(true);
		await expect(second).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

		await deferred.waitForCallCount(1);
		deferred.next([makeResult('uno')]);
		await first;

		await flushEventLoop();
		expect(deferred.calls.length).toBe(1);
	});

	it('cancels an active request between batches and skips the remaining segments', async () => {
		const deferred = createDeferredExecutor();
		const onProgress = vi.fn();
		const queue = new TranslationQueue(
			resolveWorkerEngineConfig({ batchSize: 1 }),
			deferred.executor,
			{
				onProgress,
			},
		);

		const promise = queue.submit('req-1', makePayload(['a', 'b', 'c']));
		await deferred.waitForCallCount(1);
		deferred.next([makeResult('A')]);

		expect(queue.cancel('req-1')).toBe(true);
		await expect(promise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

		await flushEventLoop();
		expect(deferred.calls.length).toBe(1);
		expect(onProgress).toHaveBeenCalledWith({ requestId: 'req-1', completed: 1, total: 3 });
	});

	it('reports a failed executor call as TRANSLATION_FAILED', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(resolveWorkerEngineConfig(), deferred.executor, {
			onProgress: () => {},
		});

		deferred.failNext(new Error('wasm trap'));
		const promise = queue.submit('req-1', makePayload(['hello']));

		await expect(promise).rejects.toMatchObject({
			code: 'TRANSLATION_FAILED',
			message: expect.stringContaining('wasm trap'),
		});
	});

	it('fails a request whose executor returns a wrong number of results', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(resolveWorkerEngineConfig(), deferred.executor, {
			onProgress: () => {},
		});

		const promise = queue.submit('req-1', makePayload(['first', 'second']));
		await deferred.waitForCallCount(1);
		deferred.next([makeResult('UNO')]);

		await expect(promise).rejects.toMatchObject({
			code: 'TRANSLATION_FAILED',
			message: expect.stringContaining('1 results for 2 segments'),
		});
	});

	it('reports model usage for active and queued translations', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(resolveWorkerEngineConfig(), deferred.executor, {
			onProgress: () => {},
		});

		expect(queue.isModelInUse('en-es')).toBe(false);

		const active = queue.submit('req-1', makePayload(['first'], ['en-es']));
		const queued = queue.submit('req-2', makePayload(['second'], ['en-fr']));

		expect(queue.isModelInUse('en-es')).toBe(true);
		expect(queue.isModelInUse('en-fr')).toBe(true);
		expect(queue.isModelInUse('missing')).toBe(false);

		await deferred.waitForCallCount(1);
		deferred.next([makeResult('uno')]);
		await active;

		expect(queue.isModelInUse('en-es')).toBe(false);
		expect(queue.isModelInUse('en-fr')).toBe(true);

		await deferred.waitForCallCount(2);
		deferred.next([makeResult('dos')]);
		await queued;

		expect(queue.isModelInUse('en-fr')).toBe(false);
	});

	it('rejects submissions after dispose with ENGINE_DISPOSED and aborts queued work', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(
			resolveWorkerEngineConfig({ batchSize: 1 }),
			deferred.executor,
			{
				onProgress: () => {},
			},
		);

		const active = queue.submit('req-1', makePayload(['a', 'b']));
		const queued = queue.submit('req-2', makePayload(['c']));

		await deferred.waitForCallCount(1);
		deferred.next([makeResult('A')]);

		const disposePromise = queue.dispose();

		await expect(queued).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
		await expect(active).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
		await disposePromise;

		expect(queue.isDisposed).toBe(true);
		await expect(queue.submit('req-3', makePayload(['d']))).rejects.toMatchObject({
			code: 'ENGINE_DISPOSED',
		});
		await flushEventLoop();
		expect(deferred.calls.length).toBe(1);
	});

	it('resolves dispose immediately when the queue is idle', async () => {
		const deferred = createDeferredExecutor();
		const queue = new TranslationQueue(resolveWorkerEngineConfig(), deferred.executor, {
			onProgress: () => {},
		});

		await expect(queue.dispose()).resolves.toBeUndefined();
	});
});
