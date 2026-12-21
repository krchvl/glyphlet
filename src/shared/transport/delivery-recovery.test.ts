import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProtocolError } from '@/shared/messaging';

import { createDeliveryRecovery } from './delivery-recovery';
import type { DeliveryRecoveryDependencies, DeliveryRetryPolicy } from './delivery-recovery';

const POLICY: DeliveryRetryPolicy = {
	maxAttempts: 3,
	initialDelayMs: 250,
	maxDelayMs: 2000,
};

afterEach(() => {
	vi.useRealTimers();
});

function createRecovery(
	overrides: Partial<DeliveryRetryPolicy> = {},
	dependencies: DeliveryRecoveryDependencies = {},
) {
	return createDeliveryRecovery({ ...POLICY, ...overrides }, dependencies);
}

function createRetryableTransportError(): unknown {
	return createProtocolError('TRANSPORT_ERROR', 'Delivery failed.', { retryable: true });
}

describe('createDeliveryRecovery', () => {
	describe('policy validation', () => {
		it.each([
			['maxAttempts below 1', { maxAttempts: 0, initialDelayMs: 100, maxDelayMs: 1000 }],
			['non-integer maxAttempts', { maxAttempts: 1.5, initialDelayMs: 100, maxDelayMs: 1000 }],
			['negative initialDelayMs', { maxAttempts: 2, initialDelayMs: -1, maxDelayMs: 1000 }],
			['negative maxDelayMs', { maxAttempts: 2, initialDelayMs: 100, maxDelayMs: -5 }],
			[
				'jitterRatio above 1',
				{ maxAttempts: 2, initialDelayMs: 100, maxDelayMs: 1000, jitterRatio: 1.5 },
			],
			[
				'negative jitterRatio',
				{ maxAttempts: 2, initialDelayMs: 100, maxDelayMs: 1000, jitterRatio: -0.1 },
			],
		] as const)('rejects a policy with %s', (_name, policy) => {
			expect(() => createDeliveryRecovery(policy)).toThrowError();
		});
	});

	describe('run', () => {
		it('resolves without retrying when the first attempt succeeds', async () => {
			const recovery = createRecovery();
			let attempts = 0;

			const result = await recovery.run(() => {
				attempts += 1;

				return Promise.resolve('ok');
			}, {});

			expect(result).toBe('ok');
			expect(attempts).toBe(1);
		});

		it('retries a retryable TRANSPORT_ERROR and resolves on a later attempt', async () => {
			const delays: number[] = [];
			const recovery = createRecovery(
				{},
				{ delay: async (ms) => void delays.push(ms), random: () => 0 },
			);
			let attempts = 0;

			const result = await recovery.run(() => {
				attempts += 1;

				if (attempts === 1) {
					return Promise.reject(createRetryableTransportError());
				}

				return Promise.resolve('recovered');
			}, {});

			expect(result).toBe('recovered');
			expect(attempts).toBe(2);
			expect(delays).toEqual([250]);
		});

		it('rejects with the last error after exhausting the attempts', async () => {
			const delays: number[] = [];
			const recovery = createRecovery(
				{},
				{ delay: async (ms) => void delays.push(ms), random: () => 0 },
			);
			let attempts = 0;

			await expect(
				recovery.run(() => {
					attempts += 1;

					return Promise.reject(createRetryableTransportError());
				}, {}),
			).rejects.toMatchObject({ code: 'TRANSPORT_ERROR', retryable: true });

			expect(attempts).toBe(3);
			expect(delays).toEqual([250, 500]);
		});

		it.each([
			[
				'a non-retryable TRANSPORT_ERROR',
				createProtocolError('TRANSPORT_ERROR', 'gone', { retryable: false }),
			],
			['REQUEST_TIMEOUT', createProtocolError('REQUEST_TIMEOUT', 'Request timed out.')],
			['REQUEST_CANCELLED', createProtocolError('REQUEST_CANCELLED', 'Request was cancelled.')],
			[
				'a retryable domain error',
				createProtocolError('MODEL_DOWNLOAD_FAILED', 'Download failed.'),
			],
		])('does not retry %s', async (_name, error) => {
			const recovery = createRecovery();
			let attempts = 0;

			await expect(
				recovery.run(() => {
					attempts += 1;

					return Promise.reject(error);
				}, {}),
			).rejects.toBe(error);

			expect(attempts).toBe(1);
		});

		it.each([
			{ elapsedMs: 0, expectedTimeoutMs: 5_000 },
			{ elapsedMs: 1, expectedTimeoutMs: 4_999 },
		])(
			'passes the remaining budget to the first attempt after $elapsedMs ms',
			async ({ elapsedMs, expectedTimeoutMs }) => {
				let nowMs = 0;
				const recovery = createRecovery(
					{},
					{
						now: () => {
							const captured = nowMs;
							nowMs += elapsedMs;

							return captured;
						},
					},
				);
				const attemptTimeouts: Array<number | null> = [];

				await recovery.run(
					(timeoutMs) => {
						attemptTimeouts.push(timeoutMs);

						return Promise.resolve('ok');
					},
					{ timeoutMs: 5_000 },
				);

				expect(attemptTimeouts).toEqual([expectedTimeoutMs]);
			},
		);

		it('passes the remaining budget to later attempts', async () => {
			let nowMs = 0;
			const recovery = createRecovery(
				{},
				{ now: () => nowMs, delay: async () => {}, random: () => 0 },
			);
			const attemptTimeouts: Array<number | null> = [];

			await expect(
				recovery.run(
					(timeoutMs) => {
						attemptTimeouts.push(timeoutMs);
						nowMs += 400;

						return attemptTimeouts.length === 1
							? Promise.reject(createRetryableTransportError())
							: Promise.resolve('recovered');
					},
					{ timeoutMs: 1_000 },
				),
			).resolves.toBe('recovered');

			expect(attemptTimeouts).toEqual([1_000, 600]);
		});

		it('stops without a further attempt when the budget is exhausted', async () => {
			const delays: number[] = [];
			const recovery = createRecovery(
				{},
				{ delay: async (ms) => void delays.push(ms), random: () => 0 },
			);
			let attempts = 0;

			await expect(
				recovery.run(
					() => {
						attempts += 1;

						return Promise.reject(createRetryableTransportError());
					},
					{ timeoutMs: 100 },
				),
			).rejects.toMatchObject({ code: 'TRANSPORT_ERROR', retryable: true });

			expect(attempts).toBe(1);
			expect(delays).toEqual([]);
		});

		it.each([0, -1])(
			'does not start an attempt with an expired %s ms budget',
			async (timeoutMs) => {
				const recovery = createRecovery({}, { now: () => 0 });
				const attempt = vi.fn(async () => 'late');

				await expect(recovery.run(attempt, { timeoutMs })).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});
				expect(attempt).not.toHaveBeenCalled();
			},
		);

		it('does not retry when a delayed backoff resumes after the deadline', async () => {
			let nowMs = 0;
			const recovery = createRecovery(
				{},
				{
					now: () => nowMs,
					random: () => 0,
					delay: async () => {
						nowMs = 1_500;
					},
				},
			);
			const attempt = vi
				.fn(async () => 'late')
				.mockRejectedValueOnce(createRetryableTransportError());

			await expect(recovery.run(attempt, { timeoutMs: 1_000 })).rejects.toMatchObject({
				code: 'REQUEST_TIMEOUT',
			});
			expect(attempt).toHaveBeenCalledTimes(1);
		});

		it.each([-10_000, 10_000])(
			'keeps the remaining budget when the system clock changes by %s ms',
			async (clockChangeMs) => {
				vi.useFakeTimers({
					now: 100_000,
					toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance'],
				});
				const recovery = createRecovery({}, { random: () => 0 });
				const attemptTimeouts: Array<number | null> = [];
				const pending = recovery.run(
					(timeoutMs) => {
						attemptTimeouts.push(timeoutMs);

						return attemptTimeouts.length === 1
							? Promise.reject(createRetryableTransportError())
							: Promise.resolve('recovered');
					},
					{ timeoutMs: 1_000 },
				);

				await Promise.resolve();
				vi.setSystemTime(100_000 + clockChangeMs);
				await vi.advanceTimersByTimeAsync(250);

				await expect(pending).resolves.toBe('recovered');
				expect(attemptTimeouts).toEqual([1_000, 750]);
			},
		);

		it('runs without a deadline when the budget is null', async () => {
			const recovery = createRecovery();
			const attemptTimeouts: Array<number | null> = [];

			await recovery.run(
				(timeoutMs) => {
					attemptTimeouts.push(timeoutMs);

					return Promise.resolve('ok');
				},
				{ timeoutMs: null },
			);

			expect(attemptTimeouts).toEqual([null]);
		});

		it('rejects with REQUEST_CANCELLED without attempting when the signal is already aborted', async () => {
			const recovery = createRecovery();
			const controller = new AbortController();
			controller.abort();
			let attempts = 0;

			await expect(
				recovery.run(
					() => {
						attempts += 1;

						return Promise.resolve('ok');
					},
					{ signal: controller.signal },
				),
			).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

			expect(attempts).toBe(0);
		});

		it('rejects with REQUEST_CANCELLED when the signal aborts during the backoff wait', async () => {
			const recovery = createRecovery({}, { delay: () => new Promise(() => {}) });
			const controller = new AbortController();
			const attempt: { reject: (error: unknown) => void } = { reject: () => {} };

			const pending = recovery.run(
				() =>
					new Promise((_resolve, reject) => {
						attempt.reject = reject;
					}),
				{ signal: controller.signal },
			);

			attempt.reject(createRetryableTransportError());
			controller.abort();

			await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		});

		it('rejects with REQUEST_CANCELLED on cancelAll after the in-flight attempt settles', async () => {
			const recovery = createRecovery();
			const attempt = { settle: () => {} };

			const pending = recovery.run(
				() =>
					new Promise<string>((resolve) => {
						attempt.settle = () => resolve('late');
					}),
				{},
			);

			recovery.cancelAll();
			attempt.settle();

			await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		});

		it.each(['signal', 'cancelAll'] as const)(
			'clears the backoff timer when cancelled through %s',
			async (cancellation) => {
				vi.useFakeTimers();
				const recovery = createRecovery({}, { random: () => 0 });
				const controller = new AbortController();
				const attempt = vi.fn(() => Promise.reject(createRetryableTransportError()));
				const pending = recovery.run(attempt, { signal: controller.signal });

				await Promise.resolve();
				expect(vi.getTimerCount()).toBe(1);

				if (cancellation === 'signal') {
					controller.abort();
				} else {
					recovery.cancelAll();
				}

				await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
				expect(vi.getTimerCount()).toBe(0);
				expect(attempt).toHaveBeenCalledTimes(1);
			},
		);
	});

	describe('backoff', () => {
		it('doubles the base delay and applies the jitter ratio to the lower bound', async () => {
			const delays: number[] = [];
			const recovery = createDeliveryRecovery(
				{ maxAttempts: 5, initialDelayMs: 100, maxDelayMs: 400, jitterRatio: 0.25 },
				{ delay: async (ms) => void delays.push(ms), random: () => 0 },
			);

			await expect(
				recovery.run(() => Promise.reject(createRetryableTransportError()), {}),
			).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });

			expect(delays).toEqual([100, 200, 400, 400]);
		});

		it('reduces the delay by the jitter ratio without exceeding maxDelayMs', async () => {
			const delays: number[] = [];
			const recovery = createDeliveryRecovery(
				{ maxAttempts: 5, initialDelayMs: 100, maxDelayMs: 400, jitterRatio: 0.25 },
				{ delay: async (ms) => void delays.push(ms), random: () => 1 },
			);

			await expect(
				recovery.run(() => Promise.reject(createRetryableTransportError()), {}),
			).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });

			expect(delays).toEqual([75, 150, 300, 300]);
			expect(delays.every((delay) => delay <= 400)).toBe(true);
		});

		it('uses full jitter range when jitterRatio is 1', async () => {
			const delays: number[] = [];
			const randomValues = [0.9, 0.1, 0.5, 0.7];
			const recovery = createDeliveryRecovery(
				{ maxAttempts: 5, initialDelayMs: 100, maxDelayMs: 400, jitterRatio: 1 },
				{
					delay: async (ms) => void delays.push(ms),
					random: () => randomValues.shift() ?? 0,
				},
			);

			await expect(
				recovery.run(() => Promise.reject(createRetryableTransportError()), {}),
			).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });

			expect(delays).toHaveLength(4);
			expect(delays[0]).toBeCloseTo(10);
			expect(delays[1]).toBeCloseTo(180);
			expect(delays[2]).toBeCloseTo(200);
			expect(delays[3]).toBeCloseTo(120);
		});
	});
});
