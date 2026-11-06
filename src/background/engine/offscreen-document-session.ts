import { createProtocolError } from '@/shared/messaging/errors';
import { createRequestCancelledError } from '@/shared/transport/errors';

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

export type OffscreenDocumentSessionOptions = {
	offscreenApi?: OffscreenDocumentApi;
	discovery?: Partial<EngineContextDiscovery>;
	contextUrl?: string;
	ensureBudgetMs?: number;
};

export type OffscreenDocumentSession = {
	// Registers a user of the document and makes sure it exists. Every retain
	// must be paired with exactly one release. An aborted retain cleans up after
	// itself: a document it just created is closed again.
	retain: (signal?: AbortSignal) => Promise<void>;
	// Removes a user. When the last user leaves, the document is closed; a later
	// retain re-creates it. The close is bounded and best-effort.
	release: () => Promise<void>;
	// Read-only discovery for status checks: does not change the refcount.
	isAlive: () => Promise<boolean>;
};

const OFFSCREEN_DOCUMENT_PATH = '/offscreen.html';
const OFFSCREEN_DOCUMENT_REASON = 'WORKERS';
const OFFSCREEN_DOCUMENT_JUSTIFICATION =
	'Hosts the local Bergamot translation and model decode Web Workers outside the extension service worker.';
const ENSURE_BUDGET_MS = 10_000;

// Shared owner of the Offscreen Document lifetime. Several background
// subsystems (the engine host adapter, the model decode relay) use one
// document; the document may only be closed when the last user releases it,
// so one subsystem's teardown cannot destroy another's worker.
export function createOffscreenDocumentSession(
	options: OffscreenDocumentSessionOptions = {},
): OffscreenDocumentSession {
	const contextUrl = options.contextUrl ?? browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
	const offscreenApi = options.offscreenApi ?? resolveOffscreenApi();
	const discovery = resolveDiscovery(options.discovery, contextUrl);
	const ensureBudgetMs = options.ensureBudgetMs ?? ENSURE_BUDGET_MS;

	let refcount = 0;
	let documentCreated = false;
	let tail: Promise<unknown> = Promise.resolve();

	function serialize<T>(operation: () => Promise<T>): Promise<T> {
		const run = tail.then(operation, operation);
		tail = run.then(
			() => undefined,
			() => undefined,
		);

		return run;
	}

	function throwIfAborted(signal?: AbortSignal): void {
		if (signal?.aborted) {
			throw createRequestCancelledError();
		}
	}

	async function ensureCreated(signal?: AbortSignal): Promise<void> {
		if (await locateExistingContext()) {
			throwIfAborted(signal);

			return;
		}

		// The discovery may have raced the abort: no document is created for an
		// already-cancelled operation.
		throwIfAborted(signal);

		await createDocument();

		// The creation may have raced the abort: a document created for a
		// cancelled operation is closed again right away.
		if (signal?.aborted) {
			await closeDocumentQuietly();
		}

		throwIfAborted(signal);
	}

	async function retain(signal?: AbortSignal): Promise<void> {
		return serialize(async () => {
			refcount += 1;
			let creation: Promise<void> | null = null;

			try {
				if (documentCreated) {
					throwIfAborted(signal);

					return;
				}

				creation = ensureCreated(signal);

				await withDeadline(creation, ensureBudgetMs, 'Offscreen document creation');

				if (signal?.aborted) {
					// The creation raced the abort; a document created for a cancelled
					// operation is closed again right away.
					await closeDocumentQuietly();
					throwIfAborted(signal);
				}

				documentCreated = true;
			} catch (error) {
				refcount -= 1;

				// A timed-out creation keeps running: when it later completes with no
				// remaining user, the document is closed instead of leaking.
				if (creation) {
					void creation.then(
						() => {
							if (refcount === 0) {
								void closeDocumentQuietly();
							}
						},
						() => {},
					);
				}

				throw error;
			}
		});
	}

	async function release(): Promise<void> {
		return serialize(async () => {
			if (refcount > 0) {
				refcount -= 1;
			}

			if (refcount > 0 || !documentCreated) {
				return;
			}

			// The close is bounded and best-effort: a hanging closeDocument must not
			// stall the caller that released the document.
			await withDeadline(closeDocumentQuietly(), ensureBudgetMs, 'Offscreen document close').catch(
				() => {},
			);
			documentCreated = false;
		});
	}

	async function isAlive(): Promise<boolean> {
		return locateExistingContext();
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
				`Failed to create the offscreen document: ${describeError(error)}`,
				{ retryable: true },
			);
		}
	}

	async function closeDocumentQuietly(): Promise<void> {
		try {
			await offscreenApi.closeDocument();
		} catch {
			// The document is already gone or is handled by the next discovery.
		}
	}

	return { retain, release, isAlive };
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
