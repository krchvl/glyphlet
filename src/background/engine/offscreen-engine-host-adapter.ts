import { isProtocolError } from '@/shared/messaging/protocol';
import type { ProtocolError } from '@/shared/messaging/protocol';
import { createProtocolError } from '@/shared/messaging/protocol';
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
import { createRequestCancelledError, DEFAULT_REQUEST_TIMEOUTS_MS } from '@/shared/transport';
import type { TransportChannel } from '@/shared/transport';
import { createDeliveryRecovery } from '@/shared/transport/delivery-recovery';
import type { DeliveryRetryPolicy } from '@/shared/transport/delivery-recovery';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createSendOnlyChannel } from '@/shared/transport/channels/adapter';
import { createTransport } from '@/shared/transport/transport';
import type { EngineHostAdapter } from './engine-host-adapter';
import { createOffscreenDocumentSession } from './offscreen-document-session';
import type { OffscreenDocumentSession } from './offscreen-document-session';

// Re-exported for consumers that configure sessions with injected test doubles.
export type { EngineContextDiscovery, OffscreenDocumentApi } from './offscreen-document-session';

export type OffscreenEngineHostAdapterOptions = {
	channel?: TransportChannel;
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

const NO_RETRY_POLICY: DeliveryRetryPolicy = {
	maxAttempts: 1,
	initialDelayMs: 0,
	maxDelayMs: 0,
};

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
	let retainPromise: Promise<void> | null = null;
	const lifetime = new AbortController();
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

						return retainAndSend(controller, () =>
							transport.send(
								'engine.initialize',
								{},
								{
									timeoutMs: remainingMs(),
									signal: controller.signal,
								},
							),
						);
					},
					{ timeoutMs: DEFAULT_REQUEST_TIMEOUTS_MS['engine.initialize'] },
				)
				.finally(() => {
					inFlightOperations.delete(controller);
				}),
		);
	}

	function loadModel(payload: EngineLoadModelPayload): Promise<EngineLoadModelResult> {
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

					return retainAndSend(controller, () =>
						transport.send(type, payload, {
							timeoutMs: remainingMs(),
							signal: controller.signal,
							requestId: options.requestId,
						}),
					);
				},
				{ timeoutMs: budgetMs },
			)
			.finally(() => {
				inFlightOperations.delete(controller);
			});
	}

	function retainAndSend<T>(controller: AbortController, send: () => Promise<T>): Promise<T> {
		return ensureRetained()
			.then(() => {
				throwIfAborted(controller.signal);

				return send();
			})
			.catch((error) => {
				if (isRetryableDeliveryFailure(error)) {
					retained = false;
				}

				throw error;
			});
	}

	// Concurrent operations share one retain: the session's refcount stays paired with the
	// adapter's single hold. The retain belongs to the adapter's lifetime rather than to the
	// caller's signal, so a cancelled operation cannot close a document another one needs.
	function ensureRetained(): Promise<void> {
		if (retained) {
			return Promise.resolve();
		}

		if (!retainPromise) {
			retainPromise = session
				.retain(lifetime.signal)
				.then(() => {
					retained = true;
				})
				.finally(() => {
					retainPromise = null;
				});
		}

		return retainPromise;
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
								if (retained) {
									retained = false;

									await session.release();
								}

								return { disposed: true };
							}

							const result = await transport.send('engine.dispose', payload, {
								timeoutMs: remainingMs(),
								signal: controller.signal,
							});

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
			retained = false;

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
		lifetime.abort();

		for (const controller of inFlightOperations) {
			controller.abort();
		}

		recovery.cancelAll();
		transport.destroy();

		await queueTail;

		if (retained) {
			retained = false;

			await session.release();
		}
	}

	function enqueueOperation<T>(operation: () => Promise<T>): Promise<T> {
		const guarded = () => {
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
