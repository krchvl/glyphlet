import { isProtocolError } from '@/engine/errors';
import type { ProtocolError } from '@/shared/messaging/errors';
import { createProtocolError } from '@/shared/messaging/errors';
import type {
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineStatusResult,
} from '@/shared/messaging/messages';
import { createRequestCancelledError } from '@/shared/transport/errors';
import { createDeliveryRecovery } from '@/shared/transport/delivery-recovery';
import type { DeliveryRetryPolicy } from '@/shared/transport/delivery-recovery';
import type { TransportChannel } from '@/shared/transport/types';
import { DEFAULT_REQUEST_TIMEOUTS_MS } from '@/shared/transport/timeouts';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createTransport } from '@/shared/transport/transport';
import type { EngineHostAdapter } from './engine-host-adapter';

export type OffscreenDocumentApi = {
	createDocument: (params: {
		url: string;
		reasons: string[];
		justification: string;
	}) => Promise<void>;
	closeDocument: () => Promise<void>;
};

export type EngineContextDiscovery = {
	getContexts: (() => Promise<unknown[]>) | null;
	matchAllClients: () => Promise<Array<{ url: string }>>;
};

export type OffscreenEngineHostAdapterOptions = {
	channel?: TransportChannel;
	offscreenApi?: OffscreenDocumentApi;
	discovery?: Partial<EngineContextDiscovery>;
	contextUrl?: string;
	recoveryPolicy?: DeliveryRetryPolicy;
	ensureContextBudgetMs?: number;
	now?: () => number;
};

const OFFSCREEN_DOCUMENT_PATH = '/offscreen.html';
const OFFSCREEN_DOCUMENT_REASON = 'WORKERS';
const OFFSCREEN_DOCUMENT_JUSTIFICATION =
	'Hosts the local Bergamot translation Web Worker outside the extension service worker.';
const ENSURE_CONTEXT_BUDGET_MS = 10_000;
const ENGINE_STATUS_BUDGET_MS: number = DEFAULT_REQUEST_TIMEOUTS_MS['engine.status'] ?? 5_000;
const ENGINE_DISPOSE_BUDGET_MS: number = DEFAULT_REQUEST_TIMEOUTS_MS['engine.dispose'] ?? 10_000;
const DELIVERY_RETRY_POLICY: DeliveryRetryPolicy = {
	maxAttempts: 2,
	initialDelayMs: 50,
	maxDelayMs: 50,
};

export function createOffscreenEngineHostAdapter(
	options: OffscreenEngineHostAdapterOptions = {},
): EngineHostAdapter {
	const contextUrl = options.contextUrl ?? browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
	const offscreenApi = options.offscreenApi ?? resolveOffscreenApi();
	const discovery = resolveDiscovery(options.discovery, contextUrl);
	// The adapter only sends requests; responses arrive through the send promise.
	// A send-only wrapper keeps this transport from registering a second runtime
	// listener next to the one the background MessageRouter already owns.
	const transport = createTransport(sendOnlyChannel(options.channel ?? createRuntimeChannel()));
	const recovery = createDeliveryRecovery(options.recoveryPolicy ?? DELIVERY_RETRY_POLICY);
	const ensureContextBudgetMs = options.ensureContextBudgetMs ?? ENSURE_CONTEXT_BUDGET_MS;
	const now = options.now ?? Date.now;

	let destroyed = false;
	let queueTail: Promise<void> = Promise.resolve();
	let creationPromise: Promise<void> | null = null;
	let creationToken: object | null = null;
	const inFlightOperations = new Set<AbortController>();

	function initialize(): Promise<EngineInitializeResult> {
		if (destroyed) {
			return Promise.reject(createDestroyedError());
		}

		return enqueueOperation(() =>
			recovery.run(
				(timeoutMs) => {
					const startedAt = now();
					const remainingMs = budgetFrom(timeoutMs, startedAt);
					const controller = registerInFlightOperation();
					const prepBudget = Math.min(
						ensureContextBudgetMs,
						remainingMs() ?? ensureContextBudgetMs,
					);

					return ensureContext(controller.signal, prepBudget)
						.then(() => {
							throwIfAborted(controller.signal);

							return transport.send(
								'engine.initialize',
								{},
								{
									timeoutMs: remainingMs(),
									signal: controller.signal,
								},
							);
						})
						.finally(() => {
							inFlightOperations.delete(controller);
						});
				},
				{ timeoutMs: DEFAULT_REQUEST_TIMEOUTS_MS['engine.initialize'] },
			),
		);
	}

	function dispose(payload: EngineDisposePayload): Promise<EngineDisposeResult> {
		if (destroyed) {
			return Promise.reject(createDestroyedError());
		}

		return enqueueOperation(() =>
			recovery.run(
				async (timeoutMs) => {
					const startedAt = now();
					const remainingMs = budgetFrom(timeoutMs, startedAt);
					const controller = registerInFlightOperation();

					try {
						const located = await withDeadline(
							locateExistingContext(controller.signal),
							remainingMs() ?? ENGINE_DISPOSE_BUDGET_MS,
							'Engine host context discovery',
						);

						if (!located) {
							return { disposed: true };
						}

						throwIfAborted(controller.signal);

						const result = await transport.send('engine.dispose', payload, {
							timeoutMs: remainingMs(),
							signal: controller.signal,
						});

						// The engine-side dispose has completed; a hanging close must not
						// block the lifecycle queue past the operation budget. A document
						// that survived the close is handled by the next discovery.
						await withDeadline(
							closeDocumentQuietly(),
							remainingMs() ?? ENGINE_DISPOSE_BUDGET_MS,
							'Offscreen document close',
						).catch(() => {});

						return result;
					} finally {
						inFlightOperations.delete(controller);
					}
				},
				{ timeoutMs: DEFAULT_REQUEST_TIMEOUTS_MS['engine.dispose'] },
			),
		);
	}

	async function getStatus(): Promise<EngineStatusResult> {
		if (destroyed) {
			throw createDestroyedError();
		}

		const startedAt = now();
		const remainingMs = budgetFrom(ENGINE_STATUS_BUDGET_MS, startedAt);

		const located = await withDeadline(
			locateExistingContext(),
			remainingMs() ?? ENGINE_STATUS_BUDGET_MS,
			'Engine host context discovery',
		);

		if (!located) {
			return { status: 'uninitialized', loadedModelIds: [] };
		}

		try {
			return await transport.send('engine.status', {}, { timeoutMs: remainingMs() });
		} catch (error) {
			if (isRetryableDeliveryFailure(error)) {
				const stillLocated = await withDeadline(
					locateExistingContext(),
					remainingMs() ?? ENGINE_STATUS_BUDGET_MS,
					'Engine host context discovery',
				);

				if (!stillLocated) {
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

	function ensureContext(signal: AbortSignal, budgetMs: number): Promise<void> {
		if (creationPromise) {
			return creationPromise;
		}

		const token = {};
		const promise = (async () => {
			try {
				if (
					await withDeadline(
						locateExistingContext(signal),
						budgetMs,
						'Offscreen document discovery',
					)
				) {
					return;
				}

				throwIfAborted(signal);

				await createDocument(signal);
			} finally {
				// The single-flight promise must never outlive its own attempt: a
				// timed-out discovery or creation has to be superseded by the next
				// call instead of blocking every later initialization.
				if (creationToken === token) {
					creationPromise = null;
					creationToken = null;
				}
			}
		})();

		creationPromise = promise;
		creationToken = token;

		return promise;
	}

	async function locateExistingContext(signal?: AbortSignal): Promise<boolean> {
		let found: boolean;

		if (discovery.getContexts) {
			const contexts = await discovery.getContexts();
			found = contexts.some((context) => describeContextUrl(context) === contextUrl);
		} else {
			const clients = await discovery.matchAllClients();
			found = clients.some((client) => client.url === contextUrl);
		}

		throwIfAborted(signal);

		return found;
	}

	async function createDocument(signal: AbortSignal): Promise<void> {
		throwIfAborted(signal);

		try {
			await offscreenApi.createDocument({
				url: contextUrl,
				reasons: [OFFSCREEN_DOCUMENT_REASON],
				justification: OFFSCREEN_DOCUMENT_JUSTIFICATION,
			});
		} catch (error) {
			// Concurrent creators may win the race; only a successful re-discovery
			// proves that the document exists.
			if (await locateExistingContext(signal)) {
				return;
			}

			throw createProtocolError(
				'TRANSPORT_ERROR',
				`Failed to create the engine offscreen document: ${describeError(error)}`,
				{ retryable: true },
			);
		}

		// The document may have been created after the operation was cancelled. It
		// belongs to this adapter (a concurrent creator would have failed ours), so
		// an unused document must not be left open.
		if (signal.aborted) {
			await closeDocumentQuietly();
			throw createRequestCancelledError();
		}
	}

	async function closeDocumentQuietly(): Promise<void> {
		try {
			await offscreenApi.closeDocument();
		} catch {
			// The document is already gone or is handled by the next discovery.
		}
	}

	function registerInFlightOperation(): AbortController {
		const controller = new AbortController();
		inFlightOperations.add(controller);

		return controller;
	}

	function budgetFrom(totalMs: number | null, startedAt: number): () => number | null {
		return () => {
			if (totalMs === null) {
				return null;
			}

			return Math.max(totalMs - (now() - startedAt), 0);
		};
	}

	return {
		initialize,
		dispose,
		getStatus,
		destroy,
	};
}

function resolveOffscreenApi(): OffscreenDocumentApi {
	const api = browser as unknown as {
		offscreen?: {
			createDocument: (params: {
				url: string;
				reasons: string[];
				justification: string;
			}) => Promise<void>;
			closeDocument: () => Promise<void>;
		};
	};

	return (
		api.offscreen ?? {
			createDocument: () =>
				Promise.reject(new Error('The offscreen API is not available in this browser.')),
			closeDocument: () =>
				Promise.reject(new Error('The offscreen API is not available in this browser.')),
		}
	);
}

function resolveDiscovery(
	overrides: Partial<EngineContextDiscovery> | undefined,
	contextUrl: string,
): EngineContextDiscovery {
	return {
		getContexts: resolveGetContexts(contextUrl),
		matchAllClients: () => matchAllClients(),
		...overrides,
	};
}

function resolveGetContexts(contextUrl: string): (() => Promise<unknown[]>) | null {
	const runtime = browser.runtime as {
		getContexts?: (filter: {
			contextTypes: string[];
			documentUrls?: string[];
		}) => Promise<unknown[]>;
	};

	// runtime.getContexts() is only available on Chrome 116+; older targets fall
	// back to clients.matchAll() (compatibility.md §3.1).
	return typeof runtime.getContexts === 'function'
		? () =>
				runtime.getContexts!({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [contextUrl] })
		: null;
}

async function matchAllClients(): Promise<Array<{ url: string }>> {
	const scope = globalThis as {
		clients?: { matchAll: (options: unknown) => Promise<Array<{ url: string }>> };
	};

	if (!scope.clients) {
		throw createProtocolError(
			'TRANSPORT_ERROR',
			'Offscreen document discovery is unavailable: no context discovery API found.',
			{ retryable: true },
		);
	}

	return scope.clients.matchAll({ includeUncontrolled: true, type: 'window' });
}

function describeContextUrl(context: unknown): string | null {
	if (typeof context !== 'object' || context === null) {
		return null;
	}

	// runtime.RuntimeContext carries documentUrl; matchAllClients entries carry url.
	const candidate = context as { documentUrl?: unknown; url?: unknown };

	if (typeof candidate.documentUrl === 'string') {
		return candidate.documentUrl;
	}

	return typeof candidate.url === 'string' ? candidate.url : null;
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

function sendOnlyChannel(channel: TransportChannel): TransportChannel {
	return {
		send: (message) => channel.send(message),
		onMessage: () => () => {},
	};
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
