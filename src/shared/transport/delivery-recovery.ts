import { createProtocolError } from '@/shared/messaging';
import type { ProtocolError } from '@/shared/messaging';

import { createRequestCancelledError } from './transport';

export type DeliveryRetryPolicy = {
	maxAttempts: number;
	initialDelayMs: number;
	maxDelayMs: number;
	jitterRatio?: number;
};

export type DeliveryRecoveryRunOptions = {
	timeoutMs?: number | null;
	signal?: AbortSignal;
};

export type DeliveryRecoveryDependencies = {
	delay?: (ms: number) => Promise<void>;
	random?: () => number;
	now?: () => number;
};

export type DeliveryRecoveryController = {
	run: <T>(
		attempt: (timeoutMs: number | null) => Promise<T>,
		options: DeliveryRecoveryRunOptions,
	) => Promise<T>;
	cancelAll: () => void;
};

const DEFAULT_JITTER_RATIO = 0.5;

export function createDeliveryRecovery(
	policy: DeliveryRetryPolicy,
	dependencies: DeliveryRecoveryDependencies = {},
): DeliveryRecoveryController {
	validatePolicy(policy);

	const delay = dependencies.delay ?? defaultDelay;
	const random = dependencies.random ?? Math.random;
	const now = dependencies.now ?? (() => performance.now());

	const activeRuns = new Set<AbortController>();

	function run<T>(
		attempt: (timeoutMs: number | null) => Promise<T>,
		options: DeliveryRecoveryRunOptions,
	): Promise<T> {
		const control = new AbortController();

		let removeForwardingListener: (() => void) | null = null;

		if (options.signal) {
			if (options.signal.aborted) {
				control.abort();
			} else {
				const forwardAbort = () => control.abort();
				options.signal.addEventListener('abort', forwardAbort, { once: true });
				removeForwardingListener = () => {
					options.signal?.removeEventListener('abort', forwardAbort);
				};
			}
		}

		activeRuns.add(control);

		return runAttempts(attempt, options, control.signal).finally(() => {
			removeForwardingListener?.();
			activeRuns.delete(control);
		});
	}

	function cancelAll(): void {
		for (const control of [...activeRuns]) {
			control.abort();
		}
	}

	async function runAttempts<T>(
		attempt: (timeoutMs: number | null) => Promise<T>,
		options: DeliveryRecoveryRunOptions,
		signal: AbortSignal,
	): Promise<T> {
		const deadline = computeDeadline(options.timeoutMs, now);
		let attemptNumber = 1;

		while (true) {
			assertNotCancelled(signal);

			try {
				const result = await attempt(computeAttemptTimeout(deadline, now));

				assertNotCancelled(signal);

				return result;
			} catch (error) {
				if (signal.aborted) {
					throw createRequestCancelledError();
				}

				if (!isRetryableTransportError(error) || attemptNumber >= policy.maxAttempts) {
					throw error;
				}

				const delayMs = computeDelayMs(attemptNumber, policy, random);

				if (isDeadlineReached(deadline, delayMs, now)) {
					throw error;
				}

				await waitFor(delayMs, signal, delay);
				attemptNumber += 1;
			}
		}
	}

	return {
		run,
		cancelAll,
	};
}

function validatePolicy(policy: DeliveryRetryPolicy): void {
	if (!Number.isInteger(policy.maxAttempts) || policy.maxAttempts < 1) {
		throw new Error('Delivery retry policy requires maxAttempts to be an integer >= 1.');
	}

	if (!Number.isFinite(policy.initialDelayMs) || policy.initialDelayMs < 0) {
		throw new Error('Delivery retry policy requires initialDelayMs to be a finite number >= 0.');
	}

	if (!Number.isFinite(policy.maxDelayMs) || policy.maxDelayMs < 0) {
		throw new Error('Delivery retry policy requires maxDelayMs to be a finite number >= 0.');
	}

	const jitterRatio = policy.jitterRatio ?? DEFAULT_JITTER_RATIO;

	if (!Number.isFinite(jitterRatio) || jitterRatio < 0 || jitterRatio > 1) {
		throw new Error('Delivery retry policy requires jitterRatio to be a number between 0 and 1.');
	}
}

function isRetryableTransportError(error: unknown): error is ProtocolError {
	if (typeof error !== 'object' || error === null) {
		return false;
	}

	const candidate = error as Record<string, unknown>;

	return candidate.code === 'TRANSPORT_ERROR' && candidate.retryable === true;
}

function computeDeadline(timeoutMs: number | null | undefined, now: () => number): number | null {
	if (timeoutMs === null || timeoutMs === undefined) {
		return null;
	}

	return now() + timeoutMs;
}

function computeAttemptTimeout(deadline: number | null, now: () => number): number | null {
	if (deadline === null) {
		return null;
	}

	const remainingMs = deadline - now();

	if (remainingMs <= 0) {
		throw createProtocolError('REQUEST_TIMEOUT', 'Request timeout budget was exhausted.');
	}

	return remainingMs;
}

function isDeadlineReached(deadline: number | null, extraMs: number, now: () => number): boolean {
	return deadline !== null && now() + extraMs >= deadline;
}

function computeDelayMs(
	attemptNumber: number,
	policy: DeliveryRetryPolicy,
	random: () => number,
): number {
	const jitterRatio = policy.jitterRatio ?? DEFAULT_JITTER_RATIO;
	const baseDelayMs = Math.min(policy.maxDelayMs, policy.initialDelayMs * 2 ** (attemptNumber - 1));

	return baseDelayMs * (1 - jitterRatio * random());
}

function assertNotCancelled(signal: AbortSignal): void {
	if (signal.aborted) {
		throw createRequestCancelledError();
	}
}

function waitFor(
	ms: number,
	signal: AbortSignal,
	delay: (ms: number, signal: AbortSignal) => Promise<void>,
): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(createRequestCancelledError());
			return;
		}

		const abortListener = () => {
			signal.removeEventListener('abort', abortListener);
			reject(createRequestCancelledError());
		};

		signal.addEventListener('abort', abortListener, { once: true });

		delay(ms, signal).then(
			() => {
				signal.removeEventListener('abort', abortListener);
				resolve();
			},
			(cause) => {
				signal.removeEventListener('abort', abortListener);
				reject(cause);
			},
		);
	});
}

function defaultDelay(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const timeoutId = setTimeout(() => {
			signal.removeEventListener('abort', abortListener);
			resolve();
		}, ms);
		const abortListener = () => {
			clearTimeout(timeoutId);
			reject(createRequestCancelledError());
		};

		signal.addEventListener('abort', abortListener, { once: true });
	});
}
