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

export type DispatchContext = {
	readonly segmentId: string;
	readonly segmentGeneration: number;
	readonly documentGeneration: number;
	readonly epoch: number;
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
	readonly format: TranslationInputFormat;
	readonly text: string;
	readonly priority: TranslationPriority;
	// The dictionary version the page will read the answer under: identical text translated against
	// another rule set is different work and must not be merged into one operation.
	readonly dictionaryFingerprint: string;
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
	// Subscriptions dropped without ever being dispatched. The only drop source
	// is cancellation: an overflow of the queue limits is reported to the caller
	// through enqueue's `false` result instead.
	onDropped: (contexts: readonly DispatchContext[], source: 'cancelled') => void;
};

export type SchedulerDependencies = {
	sendTranslation: (
		requestId: string,
		payload: TranslationStartPayload,
	) => Promise<TranslationResult>;
	cancelTranslation: (targetRequestId: string, reason: TranslationCancelReason) => Promise<void>;
};

export type SchedulerOptions = {
	maxQueuedSegments?: number;
	maxQueuedChars?: number;
	maxSubscribersPerOperation?: number;
	maxConcurrentOperations?: number;
};

export type Scheduler = {
	// Lossless backpressure: a `false` result means the queue limits are reached
	// and the caller retains ownership of the context (nothing was stored or
	// dropped). Merges into an existing operation or queued entry are accepted
	// regardless of the queue limits, up to the subscriber cap.
	enqueue: (context: DispatchContext) => boolean;
	cancelSegment: (segmentId: string, reason: TranslationCancelReason) => void;
	cancelAll: (reason: TranslationCancelReason) => void;
	queuedSubscriptionCount: () => number;
};

type QueuedEntry = {
	readonly key: string;
	readonly insertionIndex: number;
	contexts: DispatchContext[];
	priority: TranslationPriority;
};

type InFlightOperation = {
	readonly requestId: string;
	readonly key: string;
	state: 'in-flight' | 'cancelling' | 'settled';
	subscriptions: DispatchContext[];
};

const DEFAULT_MAX_QUEUED_SEGMENTS = 500;
const DEFAULT_MAX_QUEUED_CHARS = 200_000;
const DEFAULT_MAX_SUBSCRIBERS_PER_OPERATION = 200;
const DEFAULT_MAX_CONCURRENT_OPERATIONS = 1;

function dedupKeyOf(context: DispatchContext): string {
	return [
		context.sourceLanguage,
		context.targetLanguage,
		context.format,
		context.dictionaryFingerprint,
		context.text,
	].join('\u0000');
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
	const maxConcurrentOperations = Math.max(
		1,
		options.maxConcurrentOperations ?? DEFAULT_MAX_CONCURRENT_OPERATIONS,
	);

	const queue: QueuedEntry[] = [];
	const inFlight = new Map<string, InFlightOperation>();
	let insertionCounter = 0;
	let pumping = false;

	function enqueue(context: DispatchContext): boolean {
		const key = dedupKeyOf(context);

		const operation = findJoinableOperation(key);

		if (operation && operation.state === 'in-flight') {
			if (operation.subscriptions.length >= maxSubscribersPerOperation) {
				return false;
			}

			operation.subscriptions.push(context);
			return true;
		}

		const queued = queue.find((entry) => entry.key === key);

		if (queued) {
			if (queued.contexts.length >= maxSubscribersPerOperation) {
				return false;
			}

			queued.contexts.push(context);
			if (priorityRank(context.priority) < priorityRank(queued.priority)) {
				queued.priority = context.priority;
			}

			return true;
		}

		// A single segment larger than the whole character budget is still
		// queued when it lands on an empty queue: the limit bounds accumulation
		// and must not permanently stall the only segment that cannot be split
		// further.
		const fits =
			queue.length === 0 ||
			(queuedSubscriptionCount() + 1 <= maxQueuedSegments &&
				queuedChars() + context.text.length <= maxQueuedChars);

		if (!fits) {
			return false;
		}

		queue.push({
			key,
			insertionIndex: insertionCounter++,
			contexts: [context],
			priority: context.priority,
		});
		pump();
		return true;
	}

	function findJoinableOperation(key: string): InFlightOperation | undefined {
		for (const operation of inFlight.values()) {
			if (operation.key === key && operation.state === 'in-flight') {
				return operation;
			}
		}

		return undefined;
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

	function pump(): void {
		if (pumping) {
			return;
		}

		pumping = true;

		try {
			while (queue.length > 0 && activeOperationCount() < maxConcurrentOperations) {
				const entry = takeHighestPriorityEntry();
				const operation: InFlightOperation = {
					requestId: generateIdentifier(),
					key: entry.key,
					state: 'in-flight',
					subscriptions: entry.contexts,
				};

				inFlight.set(operation.requestId, operation);

				const first = operation.subscriptions[0];

				if (!first) {
					inFlight.delete(operation.requestId);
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

			if (priorityRank(candidate.priority) < priorityRank(best.priority)) {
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
		// The settlement consumes the subscriptions, and the callback may cancel
		// the whole run in reaction to a request-level error: the operation
		// stays reachable in inFlight until the callback returns, so the cancel
		// wave can still reach the remote requestId, while its subscribers are
		// already accounted for and must not be dropped a second time.
		const subscribers = [...operation.subscriptions];
		operation.state = 'settled';
		operation.subscriptions = [];

		try {
			callbacks.onSettled({
				requestId: operation.requestId,
				subscribers,
				result: outcome.result,
				error: outcome.error,
			});
		} catch {
			// The settlement path runs from a promise handler: letting the callback's
			// failure escape would surface as an unhandled rejection inside the page.
		} finally {
			// A throwing callback must not stall the queue: the next operation
			// pumps even when the settlement path failed.
			inFlight.delete(operation.requestId);

			pump();
		}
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
				entry.priority = remaining.reduce<TranslationPriority>(
					(highest, context) =>
						priorityRank(context.priority) < priorityRank(highest) ? context.priority : highest,
					'document',
				);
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
