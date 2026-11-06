import { isProtocolError } from '@/engine/errors';
import type { ProtocolError } from '@/shared/messaging/errors';
import { createProtocolError } from '@/shared/messaging/errors';
import type {
	EngineCancelTranslationPayload,
	EngineCancelTranslationResult,
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineLoadModelPayload,
	EngineLoadModelResult,
	EngineStatusResult,
	EngineUnloadModelPayload,
	EngineUnloadModelResult,
	RequestPayload,
	RequestType,
	ResponseData,
} from '@/shared/messaging/messages';
import type { WorkerTranslatePayload, WorkerTranslateResult } from '@/shared/engine-contracts';
import { createRequestCancelledError } from '@/shared/transport/errors';
import { createDeliveryRecovery } from '@/shared/transport/delivery-recovery';
import type { DeliveryRetryPolicy } from '@/shared/transport/delivery-recovery';
import type { TransportChannel } from '@/shared/transport/types';
import { DEFAULT_REQUEST_TIMEOUTS_MS } from '@/shared/transport/timeouts';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createSendOnlyChannel } from '@/shared/transport/channels/send-only';
import { createTransport } from '@/shared/transport/transport';
import type { EngineHostAdapter } from './engine-host-adapter';
import { createOffscreenDocumentSession } from './offscreen-document-session';
import type { OffscreenDocumentSession } from './offscreen-document-session';

// Re-exported for consumers that configure sessions with injected test doubles.
export type { EngineContextDiscovery, OffscreenDocumentApi } from './offscreen-document-session';

export type OffscreenEngineHostAdapterOptions = {
	channel?: TransportChannel;
	// A shared session lets several background subsystems (the engine adapter and
	// the model decode relay) own one Offscreen Document without closing it out
	// from under each other. When omitted, a private session is created.
	session?: OffscreenDocumentSession;
	offscreenApi?: import('./offscreen-document-session').OffscreenDocumentApi;
	discovery?: Partial<import('./offscreen-document-session').EngineContextDiscovery>;
	contextUrl?: string;
	recoveryPolicy?: DeliveryRetryPolicy;
	ensureContextBudgetMs?: number;
	now?: () => number;
};

const ENGINE_STATUS_BUDGET_MS: number = DEFAULT_REQUEST_TIMEOUTS_MS['engine.status'] ?? 5_000;
const ENGINE_DISPOSE_BUDGET_MS: number = DEFAULT_REQUEST_TIMEOUTS_MS['engine.dispose'] ?? 10_000;
const ENGINE_LOAD_MODEL_BUDGET_MS: number =
	DEFAULT_REQUEST_TIMEOUTS_MS['engine.loadModel'] ?? 120_000;
const ENGINE_UNLOAD_MODEL_BUDGET_MS: number =
	DEFAULT_REQUEST_TIMEOUTS_MS['engine.unloadModel'] ?? 15_000;
const ENGINE_TRANSLATE_BUDGET_MS: number =
	DEFAULT_REQUEST_TIMEOUTS_MS['engine.translate'] ?? 60_000;
const ENGINE_CANCEL_TRANSLATION_BUDGET_MS: number =
	DEFAULT_REQUEST_TIMEOUTS_MS['engine.cancelTranslation'] ?? 5_000;
const DELIVERY_RETRY_POLICY: DeliveryRetryPolicy = {
	maxAttempts: 2,
	initialDelayMs: 50,
	maxDelayMs: 50,
};

// Translation is not idempotent: a lost response after delivery must not lead to a
// second execution (AGENTS.md, protocol.md §8.3), so its sends run without retries.
const NO_RETRY_POLICY: DeliveryRetryPolicy = {
	maxAttempts: 1,
	initialDelayMs: 0,
	maxDelayMs: 0,
};

// Offscreen-hosted engine adapter. The Offscreen Document lifetime is owned by
// the shared session: initialize retains a user, dispose releases it, and the
// document survives while any other subsystem (the model decode relay) still
// holds a reference.
export function createOffscreenEngineHostAdapter(
	options: OffscreenEngineHostAdapterOptions = {},
): EngineHostAdapter {
	const session =
		options.session ??
		createOffscreenDocumentSession({
			offscreenApi: options.offscreenApi,
			discovery: options.discovery,
			contextUrl: options.contextUrl,
			ensureBudgetMs: options.ensureContextBudgetMs,
		});
	// Send-only like the other background senders: responses arrive through the
	// send promise, and no second runtime listener is registered next to the one
	// the background MessageRouter already owns.
	const transport = createTransport(
		createSendOnlyChannel(options.channel ?? createRuntimeChannel()),
	);
	const recovery = createDeliveryRecovery(options.recoveryPolicy ?? DELIVERY_RETRY_POLICY);
	const now = options.now ?? Date.now;

	let destroyed = false;
	let retained = false;
	let queueTail: Promise<void> = Promise.resolve();
	const inFlightOperations = new Set<AbortController>();

	function initialize(): Promise<EngineInitializeResult> {
		if (destroyed) {
			return Promise.reject(createDestroyedError());
		}

		const controller = registerInFlightOperation();

		return enqueueOperation(() =>
			recovery
				.run(
					(totalMs) => {
						const startedAt = now();
						const remainingMs = () =>
							totalMs === null ? null : Math.max(totalMs - (now() - startedAt), 0);

						return (retained ? Promise.resolve() : session.retain(controller.signal)).then(() => {
							retained = true;
							throwIfAborted(controller.signal);

							return transport.send(
								'engine.initialize',
								{},
								{
									timeoutMs: remainingMs(),
									signal: controller.signal,
								},
							);
						});
					},
					{ timeoutMs: DEFAULT_REQUEST_TIMEOUTS_MS['engine.initialize'] },
				)
				.finally(() => {
					inFlightOperations.delete(controller);
				}),
		);
	}

	function loadModel(payload: EngineLoadModelPayload): Promise<EngineLoadModelResult> {
		// A repeated load of an identical model revision is a worker-side reuse, so a
		// delivery retry cannot corrupt state (bergamot.md §14.3).
		return sendEngineOperation('engine.loadModel', payload, ENGINE_LOAD_MODEL_BUDGET_MS, {
			withRetry: true,
		});
	}

	function unloadModel(payload: EngineUnloadModelPayload): Promise<EngineUnloadModelResult> {
		return sendEngineOperation('engine.unloadModel', payload, ENGINE_UNLOAD_MODEL_BUDGET_MS, {
			withRetry: true,
		});
	}

	function translate(
		payload: WorkerTranslatePayload,
		options?: { requestId?: string },
	): Promise<WorkerTranslateResult> {
		return sendEngineOperation('engine.translate', payload, ENGINE_TRANSLATE_BUDGET_MS, {
			withRetry: false,
			requestId: options?.requestId,
		});
	}

	function cancelTranslation(
		payload: EngineCancelTranslationPayload,
	): Promise<EngineCancelTranslationResult> {
		return sendEngineOperation(
			'engine.cancelTranslation',
			payload,
			ENGINE_CANCEL_TRANSLATION_BUDGET_MS,
			{ withRetry: true },
		);
	}

	function sendEngineOperation<T extends RequestType>(
		type: T,
		payload: RequestPayload<T>,
		budgetMs: number | null,
		options: { withRetry: boolean; requestId?: string },
	): Promise<ResponseData<T>> {
		if (destroyed) {
			return Promise.reject(createDestroyedError());
		}

		const controller = registerInFlightOperation();
		const operationRecovery = options.withRetry
			? recovery
			: createDeliveryRecovery(NO_RETRY_POLICY);

		return operationRecovery
			.run(
				(totalMs) => {
					const startedAt = now();
					const remainingMs = () =>
						totalMs === null ? null : Math.max(totalMs - (now() - startedAt), 0);

					return (retained ? Promise.resolve() : session.retain(controller.signal)).then(() => {
						retained = true;
						throwIfAborted(controller.signal);

						return transport.send(type, payload, {
							timeoutMs: remainingMs(),
							signal: controller.signal,
							requestId: options.requestId,
						});
					});
				},
				{ timeoutMs: budgetMs },
			)
			.finally(() => {
				inFlightOperations.delete(controller);
			});
	}

	function dispose(payload: EngineDisposePayload): Promise<EngineDisposeResult> {
		if (destroyed) {
			return Promise.reject(createDestroyedError());
		}

		const controller = registerInFlightOperation();

		return enqueueOperation(() =>
			recovery
				.run(
					(totalMs) => {
						const startedAt = now();
						const remainingMs = () =>
							totalMs === null ? null : Math.max(totalMs - (now() - startedAt), 0);

						return withDeadline(
							session.isAlive(),
							remainingMs() ?? ENGINE_DISPOSE_BUDGET_MS,
							'Engine host context discovery',
						).then(async (alive) => {
							throwIfAborted(controller.signal);

							if (!alive) {
								retained = false;

								return { disposed: true };
							}

							const result = await transport.send('engine.dispose', payload, {
								timeoutMs: remainingMs(),
								signal: controller.signal,
							});

							// The engine-side dispose has completed. The document is
							// released, not unconditionally closed: the decode relay may
							// still be using it.
							await session.release();
							retained = false;

							return result;
						});
					},
					{ timeoutMs: ENGINE_DISPOSE_BUDGET_MS },
				)
				.finally(() => {
					inFlightOperations.delete(controller);
				}),
		);
	}

	async function getStatus(): Promise<EngineStatusResult> {
		if (destroyed) {
			throw createDestroyedError();
		}

		const startedAt = now();
		const remainingMs = () => Math.max(ENGINE_STATUS_BUDGET_MS - (now() - startedAt), 0);

		const alive = await withDeadline(
			session.isAlive(),
			remainingMs(),
			'Engine host context discovery',
		);

		if (!alive) {
			return { status: 'uninitialized', loadedModelIds: [] };
		}

		try {
			return await transport.send('engine.status', {}, { timeoutMs: remainingMs() });
		} catch (error) {
			if (isRetryableDeliveryFailure(error)) {
				const stillAlive = await withDeadline(
					session.isAlive(),
					remainingMs(),
					'Engine host context discovery',
				);

				if (!stillAlive) {
					return { status: 'uninitialized', loadedModelIds: [] };
				}

				// engine.status is a read-only request; the lost response is retried
				// once within the remaining budget (bergamot.md §15.5).
				return await transport.send('engine.status', {}, { timeoutMs: remainingMs() });
			}

			throw error;
		}
	}

	async function destroy(): Promise<void> {
		if (destroyed) {
			await queueTail;
			return;
		}

		destroyed = true;

		for (const controller of inFlightOperations) {
			controller.abort();
		}

		recovery.cancelAll();
		transport.destroy();

		await queueTail;
	}

	function enqueueOperation<T>(operation: () => Promise<T>): Promise<T> {
		const guarded = () => {
			// Operations already queued before destroy() must not execute afterwards.
			if (destroyed) {
				throw createDestroyedError();
			}

			return operation();
		};

		const result = queueTail.then(guarded, guarded);
		queueTail = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	function registerInFlightOperation(): AbortController {
		const controller = new AbortController();
		inFlightOperations.add(controller);

		return controller;
	}

	function isRetryableDeliveryFailure(error: unknown): boolean {
		return isProtocolError(error) && error.code === 'TRANSPORT_ERROR' && error.retryable === true;
	}

	function throwIfAborted(signal?: AbortSignal): void {
		if (signal?.aborted) {
			throw createRequestCancelledError();
		}
	}

	function withDeadline<T>(operation: Promise<T>, budgetMs: number, label: string): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			const timeoutId = setTimeout(() => {
				reject(createProtocolError('REQUEST_TIMEOUT', `${label} exceeded ${budgetMs} ms.`));
			}, budgetMs);

			operation.then(
				(value) => {
					clearTimeout(timeoutId);
					resolve(value);
				},
				(error) => {
					clearTimeout(timeoutId);
					reject(error);
				},
			);
		});
	}

	function createDestroyedError(): ProtocolError {
		return createProtocolError('ENGINE_DISPOSED', 'The engine host adapter has been destroyed.');
	}

	return {
		initialize,
		dispose,
		loadModel,
		unloadModel,
		translate,
		cancelTranslation,
		getStatus,
		destroy,
	};
}
