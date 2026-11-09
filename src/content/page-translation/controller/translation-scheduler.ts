import type {
	TranslationCancelReason,
	TranslationInputFormat,
	TranslationResult,
	TranslationStartPayload,
} from '@/shared/messaging';
import { generateIdentifier } from '@/shared/messaging';

export type TranslationPriority = 'visible' | 'near_viewport' | 'document';

export const TRANSLATION_PRIORITIES: readonly TranslationPriority[] = [
	'visible',
	'near_viewport',
	'document',
];

// Everything the controller needs to validate a result for one subscribed
// segment. The scheduler fans a settled operation out to every subscriber;
// each subscriber is validated independently by the controller.
export type DispatchContext = {
	readonly segmentId: string;
	readonly segmentGeneration: number;
	readonly documentGeneration: number;
	// Result-acceptance epoch captured at dispatch time; the controller
	// invalidates every outstanding result by bumping it before any
	// destructive transition (restore, stop, dispose, SPA navigation).
	readonly epoch: number;
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
	readonly format: TranslationInputFormat;
	readonly text: string;
	readonly priority: TranslationPriority;
};

export type SchedulerCallbacks = {
	// The worker settled one dispatched operation. `subscribers` is the set of
	// contexts that were subscribed when the result arrived; each one is
	// stale-checked by the controller before `renderer.apply`.
	onSettled: (settlement: {
		readonly requestId: string;
		readonly subscribers: readonly DispatchContext[];
		readonly result?: TranslationResult;
		readonly error?: unknown;
	}) => void;
	// Subscriptions dropped without ever being dispatched (backpressure or
	// cancellation). The controller decides whether they count as deferred.
	onDropped: (contexts: readonly DispatchContext[], source: 'backpressure' | 'cancelled') => void;
};

export type SchedulerDependencies = {
	sendTranslation: (
		requestId: string,
		payload: TranslationStartPayload,
	) => Promise<TranslationResult>;
	cancelTranslation: (targetRequestId: string, reason: TranslationCancelReason) => Promise<void>;
};

export type SchedulerOptions = {
	// Both limits count subscribed segments, not unique operations: merged
	// duplicates still occupy the page memory their subscribers represent.
	maxQueuedSegments?: number;
	maxQueuedChars?: number;
	maxSubscribersPerOperation?: number;
};

export type Scheduler = {
	enqueue: (context: DispatchContext) => void;
	cancelSegment: (segmentId: string, reason: TranslationCancelReason) => void;
	cancelAll: (reason: TranslationCancelReason) => void;
	queuedSubscriptionCount: () => number;
};

type QueuedEntry = {
	readonly key: string;
	readonly insertionIndex: number;
	contexts: DispatchContext[];
};

type InFlightOperation = {
	readonly requestId: string;
	readonly key: string;
	state: 'in-flight' | 'cancelling';
	subscriptions: DispatchContext[];
};

const DEFAULT_MAX_QUEUED_SEGMENTS = 500;
const DEFAULT_MAX_QUEUED_CHARS = 200_000;
const DEFAULT_MAX_SUBSCRIBERS_PER_OPERATION = 200;

function dedupKeyOf(context: DispatchContext): string {
	return [context.sourceLanguage, context.targetLanguage, context.format, context.text].join(
		'\u0000',
	);
}

function priorityRank(priority: TranslationPriority): number {
	return TRANSLATION_PRIORITIES.indexOf(priority);
}

export function createTranslationScheduler(
	dependencies: SchedulerDependencies,
	callbacks: SchedulerCallbacks,
	options: SchedulerOptions = {},
): Scheduler {
	const maxQueuedSegments = options.maxQueuedSegments ?? DEFAULT_MAX_QUEUED_SEGMENTS;
	const maxQueuedChars = options.maxQueuedChars ?? DEFAULT_MAX_QUEUED_CHARS;
	const maxSubscribersPerOperation =
		options.maxSubscribersPerOperation ?? DEFAULT_MAX_SUBSCRIBERS_PER_OPERATION;

	const queue: QueuedEntry[] = [];
	const inFlight = new Map<string, InFlightOperation>();
	let insertionCounter = 0;
	let pumping = false;

	function enqueue(context: DispatchContext): void {
		const key = dedupKeyOf(context);

		const operation = inFlight.get(key);

		if (operation && operation.state === 'in-flight') {
			if (operation.subscriptions.length < maxSubscribersPerOperation) {
				operation.subscriptions.push(context);
				return;
			}

			callbacks.onDropped([context], 'backpressure');
			return;
		}

		const queued = queue.find((entry) => entry.key === key);

		if (queued) {
			const fitsSubscribers = queued.contexts.length < maxSubscribersPerOperation;
			const fitsQueue =
				queuedSubscriptionCount() + 1 <= maxQueuedSegments &&
				queuedChars() + context.text.length <= maxQueuedChars;

			if (fitsSubscribers && fitsQueue) {
				queued.contexts.push(context);
				return;
			}

			callbacks.onDropped([context], 'backpressure');
			return;
		}

		enforceQueueLimits(context);

		queue.push({ key, insertionIndex: insertionCounter++, contexts: [context] });
		pump();
	}

	function queuedSubscriptionCount(): number {
		return queue.reduce((total, entry) => total + entry.contexts.length, 0);
	}

	function queuedChars(): number {
		return queue.reduce(
			(total, entry) =>
				total + entry.contexts.reduce((sum, context) => sum + context.text.length, 0),
			0,
		);
	}

	function enforceQueueLimits(incoming: DispatchContext): void {
		// A single segment larger than the whole character budget is still
		// queued: the limit bounds accumulation, it must not permanently stall
		// the only segment that cannot be split further.
		const fitsCharBudget = incoming.text.length <= maxQueuedChars;

		while (
			queue.length > 0 &&
			(queuedSubscriptionCount() + 1 > maxQueuedSegments ||
				(fitsCharBudget && queuedChars() + incoming.text.length > maxQueuedChars))
		) {
			const oldest = queue.shift();

			if (!oldest) {
				return;
			}

			callbacks.onDropped(oldest.contexts, 'backpressure');
		}
	}

	function pump(): void {
		if (pumping) {
			return;
		}

		pumping = true;

		try {
			// The worker queue is sequential (page-translation.md §6.3): one
			// dispatched request at a time, including operations that are already
			// being cancelled but have not settled yet.
			while (queue.length > 0 && activeOperationCount() < 1) {
				const entry = takeHighestPriorityEntry();
				const operation: InFlightOperation = {
					requestId: generateIdentifier(),
					key: entry.key,
					state: 'in-flight',
					subscriptions: entry.contexts,
				};

				inFlight.set(entry.key, operation);

				const first = operation.subscriptions[0];

				if (!first) {
					inFlight.delete(entry.key);
					continue;
				}

				const payload: TranslationStartPayload = {
					sourceLanguage: first.sourceLanguage,
					targetLanguage: first.targetLanguage,
					segmentId: first.segmentId,
					format: first.format,
					generation: first.segmentGeneration,
					text: first.text,
				};

				void dependencies.sendTranslation(operation.requestId, payload).then(
					(result) => settle(operation, { result }),
					(error) => settle(operation, { error }),
				);
			}
		} finally {
			pumping = false;
		}
	}

	function takeHighestPriorityEntry(): QueuedEntry {
		let bestIndex = 0;

		for (let index = 1; index < queue.length; index += 1) {
			const best = queue[bestIndex]!;
			const candidate = queue[index]!;

			if (
				priorityRank(candidate.contexts[0]!.priority) < priorityRank(best.contexts[0]!.priority)
			) {
				bestIndex = index;
			}
		}

		const entry = queue[bestIndex]!;

		queue.splice(bestIndex, 1);
		return entry;
	}

	function settle(
		operation: InFlightOperation,
		outcome: { result?: TranslationResult; error?: unknown },
	): void {
		if (inFlight.get(operation.key) === operation) {
			inFlight.delete(operation.key);
		}

		callbacks.onSettled({
			requestId: operation.requestId,
			subscribers: [...operation.subscriptions],
			result: outcome.result,
			error: outcome.error,
		});

		pump();
	}

	function cancelSegment(segmentId: string, reason: TranslationCancelReason): void {
		const dropped: DispatchContext[] = [];

		for (let index = queue.length - 1; index >= 0; index -= 1) {
			const entry = queue[index]!;
			const remaining = entry.contexts.filter((context) => context.segmentId !== segmentId);
			const removed = entry.contexts.filter((context) => context.segmentId === segmentId);

			if (removed.length === 0) {
				continue;
			}

			dropped.push(...removed);

			if (remaining.length === 0) {
				queue.splice(index, 1);
			} else {
				entry.contexts = remaining;
			}
		}

		for (const operation of inFlight.values()) {
			const removed = operation.subscriptions.filter((context) => context.segmentId === segmentId);

			if (removed.length === 0) {
				continue;
			}

			operation.subscriptions = operation.subscriptions.filter(
				(context) => context.segmentId !== segmentId,
			);
			dropped.push(...removed);
			markCancelling(operation, reason);
		}

		if (dropped.length > 0) {
			callbacks.onDropped(dropped, 'cancelled');
		}
	}

	function cancelAll(reason: TranslationCancelReason): void {
		const dropped: DispatchContext[] = [];

		for (const entry of queue.splice(0)) {
			dropped.push(...entry.contexts);
		}

		for (const operation of inFlight.values()) {
			dropped.push(...operation.subscriptions);
			operation.subscriptions = [];
			markCancelling(operation, reason);
		}

		if (dropped.length > 0) {
			callbacks.onDropped(dropped, 'cancelled');
		}
	}

	// A cancellation only reaches the worker once no subscriber still waits for
	// the result: cancelling the request must not take it away from segments
	// that are still live.
	function markCancelling(operation: InFlightOperation, reason: TranslationCancelReason): void {
		if (operation.subscriptions.length > 0 || operation.state === 'cancelling') {
			return;
		}

		operation.state = 'cancelling';
		void dependencies.cancelTranslation(operation.requestId, reason).catch(() => undefined);
	}

	function activeOperationCount(): number {
		return inFlight.size;
	}

	return {
		enqueue,
		cancelSegment,
		cancelAll,
		queuedSubscriptionCount: () => queuedSubscriptionCount(),
	};
}
