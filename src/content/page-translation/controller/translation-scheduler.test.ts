import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type {
	TranslationCancelReason,
	TranslationResult,
	TranslationStartPayload,
} from '@/shared/messaging';

import { createTranslationScheduler } from './translation-scheduler';
import type {
	DispatchContext,
	SchedulerDependencies,
	SchedulerOptions,
} from './translation-scheduler';

function context(overrides: Partial<DispatchContext> = {}): DispatchContext {
	return {
		segmentId: 'seg-1',
		segmentGeneration: 0,
		documentGeneration: 0,
		epoch: 0,
		sourceLanguage: 'en',
		targetLanguage: 'es',
		format: 'text',
		text: 'Hello',
		priority: 'document',
		dictionaryFingerprint: 'none',
		...overrides,
	};
}

function resultFor(text: string): TranslationResult {
	return {
		translatedText: text,
		sourceLanguage: 'en',
		targetLanguage: 'es',
		route: { languages: ['en', 'es'], modelIds: ['en-es'] },
	};
}

type Deferred = () => void;

type Harness = {
	scheduler: ReturnType<typeof createTranslationScheduler>;
	sendTranslation: Mock<
		(requestId: string, payload: TranslationStartPayload) => Promise<TranslationResult>
	>;
	cancelTranslation: Mock<
		(targetRequestId: string, reason: TranslationCancelReason) => Promise<void>
	>;
	settlements: Array<{
		requestId: string;
		subscribers: DispatchContext[];
		result?: TranslationResult;
		error?: unknown;
	}>;
	dropped: Array<{ contexts: DispatchContext[]; source: 'cancelled' }>;
	deferreds: Deferred[];
};

function createHarness(
	dependencies: Partial<SchedulerDependencies> = {},
	options: SchedulerOptions = {},
): Harness {
	const settlements: Harness['settlements'] = [];
	const dropped: Harness['dropped'] = [];
	const deferreds: Deferred[] = [];

	let sendTranslationImplementation: SchedulerDependencies['sendTranslation'];

	if (dependencies.sendTranslation) {
		sendTranslationImplementation = dependencies.sendTranslation;
	} else {
		sendTranslationImplementation = (_requestId, payload) => {
			void _requestId;

			return new Promise<TranslationResult>((resolve) => {
				deferreds.push(() => resolve(resultFor(payload.text)));
			});
		};
	}

	const sendTranslation: Harness['sendTranslation'] = vi.fn(sendTranslationImplementation);

	const cancelTranslation: Harness['cancelTranslation'] = vi.fn(
		dependencies.cancelTranslation ??
			(async (_targetRequestId: string, _reason: TranslationCancelReason) => {
				void _targetRequestId;
				void _reason;
			}),
	);

	const scheduler = createTranslationScheduler(
		{ sendTranslation, cancelTranslation },
		{
			onSettled: (settlement) =>
				settlements.push({ ...settlement, subscribers: [...settlement.subscribers] }),
			onDropped: (contexts, source) => dropped.push({ contexts: [...contexts], source }),
		},
		options,
	);

	return {
		scheduler,
		sendTranslation,
		cancelTranslation,
		settlements,
		dropped,
		deferreds,
	};
}

describe('createTranslationScheduler', () => {
	it('dispatches one request per unique payload and correlates the generated requestId', async () => {
		const harness = createHarness({
			sendTranslation: async (_requestId, payload) => resultFor(payload.text),
		});

		harness.scheduler.enqueue(context());
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);

		const [requestId, payload] = harness.sendTranslation.mock.calls[0]!;
		expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
		expect(payload).toEqual({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			segmentId: 'seg-1',
			format: 'text',
			generation: 0,
			text: 'Hello',
		});
		expect(harness.settlements[0]!.requestId).toBe(requestId);
	});

	it('merges identical payloads into one request with both subscribers', async () => {
		const harness = createHarness({
			sendTranslation: async (_requestId, payload) => resultFor(payload.text),
		});

		harness.scheduler.enqueue(context({ segmentId: 'a' }));
		harness.scheduler.enqueue(context({ segmentId: 'b' }));
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
		expect(harness.settlements[0]!.subscribers.map((entry) => entry.segmentId)).toEqual(['a', 'b']);
	});

	// An answer produced against one rule set is not the answer for another, so the same text under a
	// different dictionary version is separate work rather than a merged subscription.
	it('keeps the same text under different dictionary versions as separate requests', async () => {
		const harness = createHarness({
			sendTranslation: async (_requestId, payload) => resultFor(payload.text),
		});

		harness.scheduler.enqueue(context({ segmentId: 'a' }));
		harness.scheduler.enqueue(
			context({ segmentId: 'b', dictionaryFingerprint: 'a1b2c3d4e5f60718' }),
		);
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(2));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);
		expect(harness.settlements.map((settlement) => settlement.subscribers[0]?.segmentId)).toEqual([
			'a',
			'b',
		]);
	});

	it('keeps two generations of one segmentId as independent subscriptions', async () => {
		const harness = createHarness({
			sendTranslation: async (_requestId, payload) => resultFor(payload.text),
		});

		harness.scheduler.enqueue(context({ segmentId: 'seg', segmentGeneration: 0 }));
		harness.scheduler.enqueue(context({ segmentId: 'seg', segmentGeneration: 1 }));
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
		expect(harness.settlements[0]!.subscribers).toHaveLength(2);
	});

	it('does not cancel a shared request while another subscriber still waits', async () => {
		const gate: { release: (() => void) | null } = { release: null };
		const harness = createHarness({
			sendTranslation: async (_requestId) => {
				void _requestId;

				await new Promise<void>((resolve) => {
					gate.release = resolve;
				});

				return resultFor('Hola');
			},
		});

		harness.scheduler.enqueue(context({ segmentId: 'a' }));
		harness.scheduler.enqueue(context({ segmentId: 'b' }));

		await vi.waitFor(() => expect(gate.release).not.toBeNull());

		harness.scheduler.cancelSegment('a', 'superseded');

		expect(harness.cancelTranslation).not.toHaveBeenCalled();

		gate.release?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));

		expect(harness.settlements[0]!.subscribers.map((entry) => entry.segmentId)).toEqual(['b']);
	});

	it('cancels the worker request only after the last subscriber leaves', async () => {
		const harness = createHarness();

		harness.scheduler.enqueue(context());
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(1));

		const requestId = harness.sendTranslation.mock.calls[0]![0] as string;
		harness.scheduler.cancelSegment('seg-1', 'superseded');

		expect(harness.cancelTranslation).toHaveBeenCalledWith(requestId, 'superseded');
		expect(harness.dropped).toEqual([{ contexts: [context()], source: 'cancelled' }]);

		harness.deferreds[0]?.();
	});

	it('excludes a cancelling operation from joining and dispatches a fresh request', async () => {
		const harness = createHarness();

		harness.scheduler.enqueue(context({ segmentId: 'old' }));
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(1));

		const firstRequestId = harness.sendTranslation.mock.calls[0]![0] as string;
		harness.scheduler.cancelSegment('old', 'superseded');
		expect(harness.cancelTranslation).toHaveBeenCalledWith(firstRequestId, 'superseded');

		harness.scheduler.enqueue(context({ segmentId: 'new' }));

		// The cancelling operation still occupies the sequential worker slot, so
		// the fresh request waits until the old one settles.
		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(2));

		expect(harness.settlements[0]!.subscribers).toEqual([]);
		expect(harness.sendTranslation.mock.calls[1]![0]).not.toBe(firstRequestId);
	});

	it('cancels queued entries without dispatching them', async () => {
		const harness = createHarness();

		harness.scheduler.enqueue(context({ segmentId: 'active' }));
		harness.scheduler.enqueue(context({ segmentId: 'queued', text: 'Queued text' }));

		harness.scheduler.cancelSegment('queued', 'user');

		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
		expect(harness.dropped).toEqual([
			{ contexts: [context({ segmentId: 'queued', text: 'Queued text' })], source: 'cancelled' },
		]);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));
	});

	it('rejects enqueues beyond the queue segment limit without storing or dropping them', () => {
		const harness = createHarness({}, { maxQueuedSegments: 3 });

		harness.scheduler.enqueue(context({ segmentId: 'active' }));

		const accepted = [
			harness.scheduler.enqueue(context({ segmentId: 'q1', text: 'One' })),
			harness.scheduler.enqueue(context({ segmentId: 'q2', text: 'Two' })),
			harness.scheduler.enqueue(context({ segmentId: 'q3', text: 'Three' })),
		];
		const rejected = [
			harness.scheduler.enqueue(context({ segmentId: 'q4', text: 'Four' })),
			harness.scheduler.enqueue(context({ segmentId: 'q5', text: 'Five' })),
		];

		expect(accepted).toEqual([true, true, true]);
		expect(rejected).toEqual([false, false]);
		expect(harness.dropped).toEqual([]);
		expect(harness.scheduler.queuedSubscriptionCount()).toBe(3);

		harness.deferreds[0]?.();
	});

	it('merges duplicates and accepts them even when the queue is full', () => {
		const harness = createHarness({}, { maxQueuedSegments: 1 });

		harness.scheduler.enqueue(context({ segmentId: 'active', text: 'Active' }));
		harness.scheduler.enqueue(context({ segmentId: 'q2', text: 'Two' }));

		expect(harness.scheduler.enqueue(context({ segmentId: 'q3', text: 'Two' }))).toBe(true);
		expect(harness.scheduler.enqueue(context({ segmentId: 'unique', text: 'Unique' }))).toBe(false);
		expect(harness.dropped).toEqual([]);
		expect(harness.scheduler.queuedSubscriptionCount()).toBe(2);

		harness.deferreds[0]?.();
	});

	it('accepts merges into an in-flight operation regardless of the queue limits', async () => {
		const harness = createHarness({}, { maxQueuedSegments: 1 });

		harness.scheduler.enqueue(context({ segmentId: 'a' }));
		expect(harness.scheduler.enqueue(context({ segmentId: 'b', text: 'Unique' }))).toBe(true);
		expect(harness.scheduler.enqueue(context({ segmentId: 'c', text: 'Other' }))).toBe(false);
		expect(harness.scheduler.enqueue(context({ segmentId: 'd' }))).toBe(true);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));

		expect(harness.settlements[0]!.subscribers.map((c) => c.segmentId)).toEqual(['a', 'd']);
	});

	it('rejects enqueues beyond the character budget without dropping them', () => {
		const harness = createHarness({}, { maxQueuedChars: 10 });

		harness.scheduler.enqueue(context({ segmentId: 'active', text: 'Active' }));
		harness.scheduler.enqueue(context({ segmentId: 'fitting', text: 'A'.repeat(10) }));

		expect(harness.scheduler.enqueue(context({ segmentId: 'too-big', text: 'B'.repeat(11) }))).toBe(
			false,
		);
		expect(harness.dropped).toEqual([]);
		expect(harness.scheduler.queuedSubscriptionCount()).toBe(1);

		harness.deferreds[0]?.();
	});

	it('queues a single segment that alone exceeds the character budget', () => {
		const harness = createHarness({}, { maxQueuedChars: 5 });

		expect(harness.scheduler.enqueue(context({ segmentId: 'huge', text: 'A'.repeat(50) }))).toBe(
			true,
		);

		expect(harness.dropped).toEqual([]);
		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
		expect(harness.sendTranslation.mock.calls[0]![1].text).toHaveLength(50);
	});

	it('rejects enqueues beyond the per-operation subscriber cap without dropping', async () => {
		const harness = createHarness({}, { maxSubscribersPerOperation: 2 });

		expect(harness.scheduler.enqueue(context({ segmentId: 'a' }))).toBe(true);
		expect(harness.scheduler.enqueue(context({ segmentId: 'b' }))).toBe(true);
		expect(harness.scheduler.enqueue(context({ segmentId: 'c' }))).toBe(false);

		expect(harness.dropped).toEqual([]);
		expect(harness.scheduler.queuedSubscriptionCount()).toBe(0);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));
		expect(harness.settlements[0]!.subscribers.map((c) => c.segmentId).sort()).toEqual(['a', 'b']);
	});

	it('accepts a previously rejected enqueue after the queue drains', async () => {
		const harness = createHarness({}, { maxQueuedSegments: 1 });

		harness.scheduler.enqueue(context({ segmentId: 'active', text: 'Active' }));
		harness.scheduler.enqueue(context({ segmentId: 'q1', text: 'One' }));
		expect(harness.scheduler.enqueue(context({ segmentId: 'q2', text: 'Two' }))).toBe(false);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(2));

		expect(harness.scheduler.enqueue(context({ segmentId: 'q2', text: 'Two' }))).toBe(true);

		harness.deferreds[1]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(3));

		harness.deferreds[2]?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(3));
	});

	it('dispatches the next queued request only after the active one settles', async () => {
		const harness = createHarness();

		harness.scheduler.enqueue(context({ segmentId: 'first', text: 'First' }));
		harness.scheduler.enqueue(context({ segmentId: 'second', text: 'Second' }));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(2));

		expect(harness.settlements[0]!.requestId).toBe(harness.sendTranslation.mock.calls[0]![0]);
	});

	it('dispatches up to the configured number of concurrent operations', async () => {
		const harness = createHarness({}, { maxConcurrentOperations: 2 });

		harness.scheduler.enqueue(context({ segmentId: 'first', text: 'First' }));
		harness.scheduler.enqueue(context({ segmentId: 'second', text: 'Second' }));
		harness.scheduler.enqueue(context({ segmentId: 'third', text: 'Third' }));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(3));

		harness.deferreds[1]?.();
		harness.deferreds[2]?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(3));
	});

	it('propagates failures to the subscribers through onSettled', async () => {
		const harness = createHarness({
			sendTranslation: async () => {
				throw new Error('MODEL_NOT_FOUND');
			},
		});

		harness.scheduler.enqueue(context());
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(1));

		expect(harness.settlements[0]!.error).toBeInstanceOf(Error);
		expect(harness.settlements[0]!.subscribers.map((entry) => entry.segmentId)).toEqual(['seg-1']);
	});

	it('keeps a throwing settlement callback from escaping as an unhandled rejection', async () => {
		const rejections: unknown[] = [];
		const onUnhandledRejection = (reason: unknown) => rejections.push(reason);

		process.on('unhandledRejection', onUnhandledRejection);

		try {
			const scheduler = createTranslationScheduler(
				{
					sendTranslation: async (_requestId, payload) => {
						void _requestId;

						return resultFor(payload.text);
					},
					cancelTranslation: async () => {},
				},
				{
					onSettled: () => {
						throw new Error('settlement callback failed');
					},
					onDropped: () => {},
				},
			);

			scheduler.enqueue(context());
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(rejections).toEqual([]);
		} finally {
			process.off('unhandledRejection', onUnhandledRejection);
		}
	});

	it('orders the queue by priority and dispatches the highest first', async () => {
		const harness = createHarness();

		// The first request dispatches immediately and occupies the worker slot,
		// so the remaining entries compete in the queue.
		harness.scheduler.enqueue(context({ segmentId: 'active', text: 'Active' }));
		harness.scheduler.enqueue(context({ segmentId: 'document', text: 'Doc' }));
		harness.scheduler.enqueue(context({ segmentId: 'visible', text: 'Vis', priority: 'visible' }));

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(2));

		expect(harness.sendTranslation.mock.calls[1]![1]).toMatchObject({ segmentId: 'visible' });

		harness.deferreds[1]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(3));
		expect(harness.sendTranslation.mock.calls[2]![1]).toMatchObject({ segmentId: 'document' });

		harness.deferreds[2]?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(3));
	});

	it('keeps cancelling requests in the concurrency budget when the same text is requeued', async () => {
		const harness = createHarness({}, { maxConcurrentOperations: 2 });

		harness.scheduler.enqueue(context({ segmentId: 'old', text: 'Repeated' }));
		harness.scheduler.cancelSegment('old', 'superseded');
		harness.scheduler.enqueue(context({ segmentId: 'replacement', text: 'Repeated' }));
		harness.scheduler.enqueue(context({ segmentId: 'other', text: 'Other' }));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);
		expect(harness.scheduler.queuedSubscriptionCount()).toBe(1);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(3));
		expect(harness.settlements[0]?.subscribers).toEqual([]);

		harness.scheduler.cancelAll('navigation');
		expect(harness.cancelTranslation.mock.calls.map(([requestId]) => requestId)).toEqual(
			harness.sendTranslation.mock.calls.map(([requestId]) => requestId),
		);

		harness.deferreds[1]?.();
		harness.deferreds[2]?.();
		await vi.waitFor(() => expect(harness.settlements).toHaveLength(3));
	});

	it('promotes queued duplicate text to the highest priority of its subscribers', async () => {
		const harness = createHarness();

		harness.scheduler.enqueue(context({ segmentId: 'active', text: 'Active' }));
		harness.scheduler.enqueue(context({ segmentId: 'offscreen', text: 'Repeated' }));
		harness.scheduler.enqueue(
			context({ segmentId: 'near', text: 'Near', priority: 'near_viewport' }),
		);
		harness.scheduler.enqueue(
			context({ segmentId: 'visible', text: 'Repeated', priority: 'visible' }),
		);

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(2));
		expect(harness.sendTranslation.mock.calls[1]?.[1].text).toBe('Repeated');

		harness.deferreds[1]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(3));
		expect(harness.settlements[1]?.subscribers.map(({ segmentId }) => segmentId)).toEqual([
			'offscreen',
			'visible',
		]);
		harness.deferreds[2]?.();
	});

	it('lowers queued duplicate priority when its visible subscriber is cancelled', async () => {
		const harness = createHarness();

		harness.scheduler.enqueue(context({ segmentId: 'active', text: 'Active' }));
		harness.scheduler.enqueue(
			context({ segmentId: 'visible', text: 'Repeated', priority: 'visible' }),
		);
		harness.scheduler.enqueue(context({ segmentId: 'offscreen', text: 'Repeated' }));
		harness.scheduler.enqueue(
			context({ segmentId: 'near', text: 'Near', priority: 'near_viewport' }),
		);
		harness.scheduler.cancelSegment('visible', 'superseded');

		harness.deferreds[0]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(2));
		expect(harness.sendTranslation.mock.calls[1]?.[1].text).toBe('Near');

		harness.deferreds[1]?.();
		await vi.waitFor(() => expect(harness.sendTranslation).toHaveBeenCalledTimes(3));
		harness.deferreds[2]?.();
	});

	it('cancelAll clears the queue, cancels in-flight requests and reports every context', async () => {
		const harness = createHarness();

		harness.scheduler.enqueue(context({ segmentId: 'active' }));
		harness.scheduler.enqueue(context({ segmentId: 'queued', text: 'Queued' }));

		harness.scheduler.cancelAll('navigation');

		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
		const activeRequestId = harness.sendTranslation.mock.calls[0]![0] as string;
		expect(harness.cancelTranslation).toHaveBeenCalledWith(activeRequestId, 'navigation');
		expect(harness.dropped).toEqual([
			{
				contexts: [
					context({ segmentId: 'queued', text: 'Queued' }),
					context({ segmentId: 'active' }),
				],
				source: 'cancelled',
			},
		]);

		harness.deferreds[0]?.();
	});
});
