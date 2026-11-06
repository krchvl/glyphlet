import { generateIdentifier } from '@/shared/messaging';
import { createDeliveryRecovery } from '@/shared/transport/delivery-recovery';
import type { DeliveryRetryPolicy } from '@/shared/transport/delivery-recovery';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createSendOnlyChannel } from '@/shared/transport/channels/send-only';
import { createTransport } from '@/shared/transport/transport';
import type { TransportChannel } from '@/shared/transport/types';

import type {
	EngineContextDiscovery,
	OffscreenDocumentApi,
} from '@/background/engine/offscreen-engine-host-adapter';
import { createProtocolError } from '@/shared/messaging/errors';
import { DEFAULT_REQUEST_TIMEOUTS_MS } from '@/shared/transport/timeouts';
import { decodeBase64, encodeBase64 } from './zstd-decode-protocol';
import type { ZstdDecoder } from './zstd-decoder';

export type OffscreenZstdDecoderHostOptions = {
	channel?: TransportChannel;
	offscreenApi?: OffscreenDocumentApi;
	discovery?: Partial<EngineContextDiscovery>;
	contextUrl?: string;
	recoveryPolicy?: DeliveryRetryPolicy;
	ensureBudgetMs?: number;
	now?: () => number;
};

const OFFSCREEN_DOCUMENT_PATH = '/offscreen.html';
const OFFSCREEN_DOCUMENT_REASON = 'WORKERS';
const OFFSCREEN_DOCUMENT_JUSTIFICATION =
	'Hosts the local Bergamot translation and model decode Web Workers outside the extension service worker.';
const ENSURE_BUDGET_MS = 10_000;
const DELIVERY_RETRY_POLICY: DeliveryRetryPolicy = {
	maxAttempts: 2,
	initialDelayMs: 50,
	maxDelayMs: 50,
};

// Chrome MV3 service workers have no Worker constructor, so zstd decoding runs
// in the offscreen document's decode worker and compressed pieces are pushed to
// it over the transport. Firefox keeps the direct in-background decoder; the
// choice is made at the background entrypoint.
export function createOffscreenZstdDecoderFactory(
	options: OffscreenZstdDecoderHostOptions = {},
): () => ZstdDecoder {
	const contextUrl = options.contextUrl ?? browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
	const offscreenApi = options.offscreenApi ?? resolveOffscreenApi();
	const discovery = resolveDiscovery(options.discovery, contextUrl);
	// Send-only like the engine adapter: responses arrive through the send
	// promise, and no second runtime listener is registered next to the router's.
	const transport = createTransport(
		createSendOnlyChannel(options.channel ?? createRuntimeChannel()),
	);
	const recovery = createDeliveryRecovery(options.recoveryPolicy ?? DELIVERY_RETRY_POLICY);
	const ensureBudgetMs = options.ensureBudgetMs ?? ENSURE_BUDGET_MS;
	const now = options.now ?? Date.now;

	let ensurePromise: Promise<void> | null = null;

	function push(
		decoderId: string,
		chunk: Uint8Array,
		last: boolean,
	): Promise<Uint8Array<ArrayBuffer>[]> {
		return recovery
			.run(
				(totalMs) => {
					const startedAt = now();
					const remainingMs = () =>
						totalMs === null ? null : Math.max(totalMs - (now() - startedAt), 0);

					return withDeadline(
						ensureContext(),
						Math.min(ensureBudgetMs, remainingMs() ?? ensureBudgetMs),
						'Offscreen document creation for model decoding',
					).then(() => {
						return transport.send(
							'zstd.push',
							{ decoderId, chunk: encodeBase64(chunk), last },
							{ timeoutMs: remainingMs() },
						);
					});
				},
				{ timeoutMs: DEFAULT_REQUEST_TIMEOUTS_MS['zstd.push'] },
			)
			.then((result) => {
				return result.chunks.map(decodeBase64);
			});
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

	function close(decoderId: string): void {
		// Best effort: the relay also reaps idle decoders, so a lost close (browser
		// teardown, missing document) must not surface as a download error.
		void transport.send('zstd.close', { decoderId }).catch(() => {});
	}

	async function ensureContext(): Promise<void> {
		if (ensurePromise) {
			return ensurePromise;
		}

		const promise = (async () => {
			try {
				if (await locateExistingContext()) {
					return;
				}

				await createDocument();
			} finally {
				// A failed attempt must be superseded by the next push instead of
				// caching the failure forever (same contract as the engine adapter).
				ensurePromise = null;
			}
		})();

		ensurePromise = promise;

		return promise;
	}

	async function locateExistingContext(): Promise<boolean> {
		if (discovery.getContexts) {
			const contexts = await discovery.getContexts();

			return contexts.some((context) => describeContextUrl(context) === contextUrl);
		}

		const clients = await discovery.matchAllClients();

		return clients.some((client) => client.url === contextUrl);
	}

	async function createDocument(): Promise<void> {
		try {
			await offscreenApi.createDocument({
				url: contextUrl,
				reasons: [OFFSCREEN_DOCUMENT_REASON],
				justification: OFFSCREEN_DOCUMENT_JUSTIFICATION,
			});
		} catch (error) {
			// A concurrent creator may win the race; only a successful re-discovery
			// proves that the document exists.
			if (await locateExistingContext()) {
				return;
			}

			throw createProtocolError(
				'TRANSPORT_ERROR',
				`Failed to create the offscreen document for model decoding: ${describeError(error)}`,
				{ retryable: true },
			);
		}
	}

	return () => {
		const decoderId = generateIdentifier();

		return {
			push: (chunk, last) => push(decoderId, chunk, last),
			destroy: () => close(decoderId),
		};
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

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
