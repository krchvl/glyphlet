import { describe, expect, it, vi } from 'vitest';
import { createTransport } from '@/shared/transport/transport';
import {
	createAdapterChannel,
	matchDeliveryFailureKind,
} from '@/shared/transport/channels/adapter';
import type { MessagingAdapter, RawRuntimeListener } from '@/shared/transport/channels/adapter';
import type {
	DeliveryFailureKind,
	TransportChannel,
	TransportChannelListener,
} from '@/shared/transport';
import { createOffscreenEngineHostAdapter } from './offscreen-engine-host-adapter';
import { createOffscreenDocumentSession } from './offscreen-document-session';
import type { EngineContextDiscovery, OffscreenDocumentApi } from './offscreen-engine-host-adapter';

const CHROME_DELIVERY_PATTERNS: ReadonlyArray<readonly [RegExp, DeliveryFailureKind]> = [
	[/extension context invalidated/, 'context-invalidated'],
	[/receiving end does not exist/, 'context-unavailable'],
	[/message port closed/, 'response-channel-closed'],
	[/message channel closed/, 'response-channel-closed'],
];

const RECEIVING_END_ERROR = 'Could not establish connection. Receiving end does not exist.';

type OffscreenSimulation = {
	channel: TransportChannel;
	setDocumentPresent: (present: boolean) => void;
	isDocumentPresent: () => boolean;
	hasBackgroundListener: () => boolean;
	getChannelListenerRegistrations: () => number;
	requestLog: string[];
	translateRequestIds: string[];
	failNextDeliveryWith: (message: string) => void;
	hangNextRequest: () => void;
};

function createOffscreenSimulation(): OffscreenSimulation {
	let backgroundListener: RawRuntimeListener | null = null;
	let channelListenerRegistrations = 0;
	let endpointListener: TransportChannelListener | null = null;
	let endpointAlive = false;
	let forcedDeliveryError: string | null = null;
	let hanging = false;
	let offscreenState: 'uninitialized' | 'ready' = 'uninitialized';
	const requestLog: string[] = [];
	const translateRequestIds: string[] = [];

	function deliverToEndpoint(
		message: unknown,
		resolve: (value: unknown) => void,
		reject: (cause: unknown) => void,
	): void {
		if (forcedDeliveryError) {
			const cause = new Error(forcedDeliveryError);
			forcedDeliveryError = null;
			reject(cause);
			return;
		}

		if (!endpointAlive) {
			reject(new Error(RECEIVING_END_ERROR));
			return;
		}

		queueMicrotask(() => {
			if (!endpointAlive) {
				reject(new Error(RECEIVING_END_ERROR));
				return;
			}

			let settled = false;
			const willRespond = endpointListener?.(message, undefined, (response: unknown) => {
				if (settled) {
					return;
				}

				settled = true;
				resolve(response);
			});

			if (!willRespond && !settled) {
				resolve(undefined);
			}
		});
	}

	const backgroundAdapter: MessagingAdapter = {
		id: 'chrome',
		sendMessage: (message) =>
			new Promise((resolve, reject) => {
				deliverToEndpoint(message, resolve, reject);
			}),
		addMessageListener: (listener) => {
			backgroundListener = listener;

			return () => {
				backgroundListener = null;
			};
		},
		classifyDeliveryError: (cause) => matchDeliveryFailureKind(cause, CHROME_DELIVERY_PATTERNS),
	};

	const endpointChannel: TransportChannel = {
		send: (message) =>
			new Promise((resolve) => {
				queueMicrotask(() => {
					if (!backgroundListener) {
						resolve(undefined);
						return;
					}

					let settled = false;
					const willRespond = backgroundListener(message, undefined, (response) => {
						if (settled) {
							return;
						}

						settled = true;
						resolve(response);
					});

					if (!willRespond && !settled) {
						resolve(undefined);
					}
				});
			}),
		onMessage: (listener) => {
			endpointListener = listener;

			return () => {
				endpointListener = null;
			};
		},
	};

	const offscreenTransport = createTransport(endpointChannel);

	offscreenTransport.onRequest('engine.initialize', async () => {
		requestLog.push('initialize');

		if (hanging) {
			return new Promise(() => {});
		}

		offscreenState = 'ready';
		return { initialized: true, loadedModelIds: [] };
	});

	offscreenTransport.onRequest('engine.dispose', async () => {
		requestLog.push('dispose');

		if (hanging) {
			return new Promise(() => {});
		}

		offscreenState = 'uninitialized';
		return { disposed: true };
	});

	offscreenTransport.onRequest('engine.status', async () => {
		requestLog.push('status');

		if (hanging) {
			return new Promise(() => {});
		}

		return { status: offscreenState, loadedModelIds: [] };
	});

	offscreenTransport.onRequest('engine.loadModel', async (payload) => {
		requestLog.push(`loadModel:${payload.modelId}`);

		if (hanging) {
			return new Promise(() => {});
		}

		return { modelId: payload.modelId, reused: false };
	});

	offscreenTransport.onRequest('engine.unloadModel', async () => {
		requestLog.push('unloadModel');

		if (hanging) {
			return new Promise(() => {});
		}

		return { unloaded: true };
	});

	offscreenTransport.onRequest('engine.translate', async (payload, context) => {
		requestLog.push('translate');
		translateRequestIds.push(context.requestId);

		if (hanging) {
			return new Promise(() => {});
		}

		return {
			segments: payload.segments.map((text, index) => ({ index, text, sentences: [] })),
		};
	});

	offscreenTransport.onRequest('engine.cancelTranslation', async () => {
		requestLog.push('cancelTranslation');

		if (hanging) {
			return new Promise(() => {});
		}

		return { cancelled: true };
	});

	return {
		channel: {
			...createAdapterChannel(backgroundAdapter),
			onMessage: (listener) => {
				channelListenerRegistrations += 1;
				return createAdapterChannel(backgroundAdapter).onMessage(listener);
			},
		},
		setDocumentPresent: (present) => {
			endpointAlive = present;
		},
		isDocumentPresent: () => endpointAlive,
		hasBackgroundListener: () => backgroundListener !== null,
		getChannelListenerRegistrations: () => channelListenerRegistrations,
		requestLog,
		translateRequestIds,
		failNextDeliveryWith: (message) => {
			forcedDeliveryError = message;
		},
		hangNextRequest: () => {
			hanging = true;
		},
	};
}

function createAdapterHarness(
	overrides: {
		discovery?: Partial<EngineContextDiscovery>;
		onCreate?: () => void | Promise<void>;
		onClose?: () => void | Promise<void>;
		ensureContextBudgetMs?: number;
		simulation?: OffscreenSimulation;
	} = {},
) {
	const simulation = overrides.simulation ?? createOffscreenSimulation();
	const calls: string[] = [];

	const offscreenApi: OffscreenDocumentApi = {
		createDocument: async () => {
			calls.push('create');
			await (overrides.onCreate ?? (() => simulation.setDocumentPresent(true)))();
		},
		closeDocument: async () => {
			calls.push('close');
			await (overrides.onClose ?? (() => simulation.setDocumentPresent(false)))();
		},
	};

	const defaultDiscovery: EngineContextDiscovery = {
		// RuntimeContext carries documentUrl; only matchAllClients entries use url.
		getContexts: async () =>
			simulation.isDocumentPresent() ? [{ documentUrl: OFFSCREEN_URL }] : [],
		matchAllClients: async () => (simulation.isDocumentPresent() ? [{ url: OFFSCREEN_URL }] : []),
	};

	const adapter = createOffscreenEngineHostAdapter({
		channel: simulation.channel,
		offscreenApi,
		discovery: overrides.discovery ?? defaultDiscovery,
		contextUrl: OFFSCREEN_URL,
		recoveryPolicy: { maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 1 },
		ensureContextBudgetMs: overrides.ensureContextBudgetMs,
	});

	return { adapter, simulation, calls };
}

const OFFSCREEN_URL = 'chrome-extension://test/offscreen.html';

describe('createOffscreenEngineHostAdapter', () => {
	describe('initialize', () => {
		it('creates the offscreen document and forwards the request', async () => {
			const { adapter, calls } = createAdapterHarness();

			await expect(adapter.initialize()).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});

			expect(calls).toEqual(['create']);
		});

		it('shares one creation between concurrent initialize calls', async () => {
			const { adapter, calls } = createAdapterHarness();

			const [first, second] = await Promise.all([adapter.initialize(), adapter.initialize()]);

			expect(first).toEqual({ initialized: true, loadedModelIds: [] });
			expect(second).toEqual({ initialized: true, loadedModelIds: [] });
			expect(calls).toEqual(['create']);
		});

		it('does not create a document when discovery finds one', async () => {
			const { adapter, calls } = createAdapterHarness();

			await adapter.initialize();
			await adapter.initialize();

			expect(calls).toEqual(['create']);
		});

		it('falls back to clients.matchAll with an exact URL comparison', async () => {
			const foreignUrl = createAdapterHarness({
				discovery: {
					getContexts: null,
					matchAllClients: async () => [{ url: 'chrome-extension://test/popup.html' }],
				},
			});

			await foreignUrl.adapter.initialize();
			expect(foreignUrl.calls).toEqual(['create']);

			const matchingUrl = createAdapterHarness({
				discovery: {
					getContexts: null,
					matchAllClients: async () => [{ url: OFFSCREEN_URL }],
				},
			});
			matchingUrl.simulation.setDocumentPresent(true);

			await matchingUrl.adapter.initialize();
			expect(matchingUrl.calls).toEqual([]);
		});

		it('recovers when the document disappears between discovery and the request', async () => {
			const { adapter, simulation, calls } = createAdapterHarness();

			simulation.setDocumentPresent(true);
			simulation.setDocumentPresent(false);
			simulation.failNextDeliveryWith(RECEIVING_END_ERROR);

			await expect(adapter.initialize()).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});

			expect(calls).toEqual(['create']);
			expect(simulation.requestLog).toEqual(['initialize']);
		});

		it('retries creation after a failed createDocument attempt', async () => {
			let createAttempts = 0;
			const { adapter, simulation } = createAdapterHarness({
				onCreate: () => {
					createAttempts += 1;

					if (createAttempts === 1) {
						throw new Error('create failed');
					}

					simulation.setDocumentPresent(true);
				},
			});

			await expect(adapter.initialize()).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});
			expect(createAttempts).toBe(2);
		});

		it('treats an already-exists error as success only when the document is found', async () => {
			const alreadyCreated = createAdapterHarness({
				onCreate: () => {
					throw new Error('Requested document already exists.');
				},
			});
			alreadyCreated.simulation.setDocumentPresent(true);

			await expect(alreadyCreated.adapter.initialize()).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});

			const trulyMissing = createAdapterHarness({
				onCreate: () => {
					throw new Error('Requested document already exists.');
				},
			});

			await expect(trulyMissing.adapter.initialize()).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
				retryable: true,
			});
		});

		it('does not retry after a request timeout', async () => {
			vi.useFakeTimers();
			try {
				const { adapter, simulation, calls } = createAdapterHarness();
				simulation.hangNextRequest();

				const initializePromise = adapter.initialize();
				const rejection = expect(initializePromise).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});

				await vi.advanceTimersByTimeAsync(60_000);
				await rejection;

				expect(calls).toEqual(['create']);
			} finally {
				vi.useRealTimers();
			}
		});
	});

	describe('getStatus', () => {
		it('reports uninitialized without creating a document when none exists', async () => {
			const { adapter, calls } = createAdapterHarness();

			await expect(adapter.getStatus()).resolves.toEqual({
				status: 'uninitialized',
				loadedModelIds: [],
			});
			expect(calls).toEqual([]);
		});

		it('reports the actual offscreen state after a background restart', async () => {
			const { adapter, calls } = createAdapterHarness();

			await adapter.initialize();
			expect(calls).toEqual(['create']);

			await expect(adapter.getStatus()).resolves.toEqual({
				status: 'ready',
				loadedModelIds: [],
			});
		});

		it('reports uninitialized when the document disappears before the status request', async () => {
			const { adapter, simulation, calls } = createAdapterHarness();

			await adapter.initialize();
			simulation.setDocumentPresent(false);

			await expect(adapter.getStatus()).resolves.toEqual({
				status: 'uninitialized',
				loadedModelIds: [],
			});
			expect(calls).toEqual(['create']);
		});

		it('recreates the document after a status check found it gone', async () => {
			const { adapter, simulation, calls } = createAdapterHarness();

			await adapter.initialize();
			simulation.setDocumentPresent(false);

			await expect(adapter.getStatus()).resolves.toEqual({
				status: 'uninitialized',
				loadedModelIds: [],
			});

			await expect(adapter.initialize()).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});
			expect(simulation.requestLog).toEqual(['initialize', 'initialize']);
			expect(calls).toEqual(['create', 'create']);
		});
	});

	describe('dispose', () => {
		it('returns disposed:true without creating a document when none exists', async () => {
			const { adapter, calls } = createAdapterHarness();

			await expect(adapter.dispose({ reason: 'idle' })).resolves.toEqual({ disposed: true });
			expect(calls).toEqual([]);
		});

		it('recreates the document when dispose found it externally closed', async () => {
			const { adapter, simulation, calls } = createAdapterHarness();

			await adapter.initialize();
			simulation.setDocumentPresent(false);

			await expect(adapter.dispose({ reason: 'idle' })).resolves.toEqual({ disposed: true });

			await expect(adapter.initialize()).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});
			expect(simulation.requestLog).toEqual(['initialize', 'initialize']);
			expect(calls).toEqual(['create', 'close', 'create']);
		});

		it('disposes remotely and closes the document after the response', async () => {
			const { adapter, simulation, calls } = createAdapterHarness();

			await adapter.initialize();
			await adapter.dispose({ reason: 'idle' });

			expect(simulation.requestLog).toEqual(['initialize', 'dispose']);
			expect(calls).toEqual(['create', 'close']);
		});

		it('does not create a document for a repeated dispose', async () => {
			const { adapter, calls } = createAdapterHarness();

			await adapter.initialize();
			await adapter.dispose({ reason: 'idle' });

			await expect(adapter.dispose({ reason: 'idle' })).resolves.toEqual({ disposed: true });
			expect(calls).toEqual(['create', 'close']);
		});
	});

	describe('lifecycle races', () => {
		it('executes dispose after a pending initialize in submission order', async () => {
			const { adapter, simulation, calls } = createAdapterHarness();

			const initializePromise = adapter.initialize();
			const disposePromise = adapter.dispose({ reason: 'reconfiguration' });
			const reinitialize = adapter.initialize();

			await initializePromise;
			await disposePromise;

			expect(simulation.requestLog).toEqual(['initialize', 'dispose']);
			expect(calls).toEqual(['create', 'close']);

			await reinitialize;
			expect(simulation.requestLog).toEqual(['initialize', 'dispose', 'initialize']);
			expect(calls).toEqual(['create', 'close', 'create']);
		});
	});

	describe('destroy', () => {
		it('rejects subsequent operations with ENGINE_DISPOSED', async () => {
			const { adapter } = createAdapterHarness();

			await adapter.destroy();

			await expect(adapter.initialize()).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			await expect(adapter.dispose({})).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			await expect(adapter.getStatus()).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			await expect(adapter.destroy()).resolves.toBeUndefined();
		});

		it('stops operations that were queued before destroy once they reach execution', async () => {
			const { adapter, simulation, calls } = createAdapterHarness();
			simulation.hangNextRequest();

			const first = adapter.initialize();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(calls).toEqual(['create']);

			const second = adapter.initialize();
			const destroyed = adapter.destroy();

			await expect(first).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
			await destroyed;

			await expect(second).rejects.toMatchObject({ code: 'ENGINE_DISPOSED' });
			// The aborted initialize had already retained the document, so destroy
			// releases the adapter's lease and the document closes.
			expect(calls).toEqual(['create', 'close']);
			expect(simulation.requestLog).toEqual(['initialize']);
		});

		it('aborts an initialize waiting in context discovery', async () => {
			let releaseDiscovery: (() => void) | null = null;
			const discoveryGate = new Promise<unknown[]>((resolve) => {
				releaseDiscovery = () => resolve([]);
			});

			const { adapter, calls, simulation } = createAdapterHarness({
				discovery: {
					getContexts: () => discoveryGate,
				},
			});

			const initializePromise = adapter.initialize();
			await Promise.resolve();
			await Promise.resolve();

			const destroyed = adapter.destroy();
			releaseDiscovery!();

			await expect(initializePromise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
			await destroyed;

			expect(calls).toEqual([]);
			expect(simulation.requestLog).toEqual([]);
		});

		it('registers no incoming channel listener (send-only transport)', async () => {
			const { adapter, simulation } = createAdapterHarness();

			expect(simulation.getChannelListenerRegistrations()).toBe(0);
			expect(simulation.hasBackgroundListener()).toBe(false);

			await adapter.initialize();
			await adapter.destroy();

			expect(simulation.getChannelListenerRegistrations()).toBe(0);
		});
	});

	describe('context discovery', () => {
		it('ignores offscreen documents with a different URL', async () => {
			const { adapter, calls } = createAdapterHarness({
				discovery: {
					getContexts: async () => [{ documentUrl: 'chrome-extension://test/other.html' }],
				},
			});

			await expect(adapter.initialize()).resolves.toEqual({
				initialized: true,
				loadedModelIds: [],
			});

			expect(calls).toEqual(['create']);
		});

		it('does not treat a foreign offscreen document as present for status', async () => {
			const { adapter, calls } = createAdapterHarness({
				discovery: {
					getContexts: async () => [{ documentUrl: 'chrome-extension://test/other.html' }],
				},
			});

			await expect(adapter.getStatus()).resolves.toEqual({
				status: 'uninitialized',
				loadedModelIds: [],
			});
			expect(calls).toEqual([]);
		});
	});

	describe('timeout budgets', () => {
		it('charges context preparation to the request deadline', async () => {
			vi.useFakeTimers();
			try {
				const { adapter, simulation, calls } = createAdapterHarness({
					discovery: {
						getContexts: () =>
							new Promise((resolve) => {
								setTimeout(() => resolve([]), 10_000);
							}),
					},
				});
				simulation.hangNextRequest();

				const initializePromise = adapter.initialize();
				const rejection = expect(initializePromise).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});

				await vi.advanceTimersByTimeAsync(60_000);
				await rejection;

				expect(calls).toEqual(['create']);
			} finally {
				vi.useRealTimers();
			}
		});

		it('bounds the total status budget including discovery', async () => {
			vi.useFakeTimers();
			try {
				const { adapter } = createAdapterHarness({
					discovery: {
						getContexts: () => new Promise(() => {}),
					},
				});

				const statusPromise = adapter.getStatus();
				const rejection = expect(statusPromise).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});

				await vi.advanceTimersByTimeAsync(5_000);
				await rejection;
			} finally {
				vi.useRealTimers();
			}
		});

		it('bounds dispose discovery by the dispose budget', async () => {
			vi.useFakeTimers();
			try {
				const { adapter, calls } = createAdapterHarness({
					discovery: {
						getContexts: () => new Promise(() => {}),
					},
				});

				const disposePromise = adapter.dispose({ reason: 'idle' });
				const rejection = expect(disposePromise).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});

				await vi.advanceTimersByTimeAsync(10_000);
				await rejection;

				expect(calls).toEqual([]);
			} finally {
				vi.useRealTimers();
			}
		});

		it('supersedes a hung creation attempt after the preparation deadline', async () => {
			vi.useFakeTimers();
			try {
				let discoveryCalls = 0;
				let releaseSecondDiscovery: (() => void) | null = null;
				const { adapter, calls } = createAdapterHarness({
					discovery: {
						getContexts: () => {
							discoveryCalls += 1;

							if (discoveryCalls === 1) {
								return new Promise(() => {});
							}

							return new Promise((resolve) => {
								releaseSecondDiscovery = () => resolve([]);
							});
						},
					},
					ensureContextBudgetMs: 1_000,
				});

				const first = adapter.initialize();
				const firstRejection = expect(first).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});
				await vi.advanceTimersByTimeAsync(1_000);
				await firstRejection;
				expect(discoveryCalls).toBe(1);
				expect(calls).toEqual([]);

				const second = adapter.initialize();
				await vi.advanceTimersByTimeAsync(0);
				releaseSecondDiscovery!();
				await vi.advanceTimersByTimeAsync(0);
				await vi.advanceTimersByTimeAsync(1_000);

				await expect(second).resolves.toEqual({ initialized: true, loadedModelIds: [] });
				expect(discoveryCalls).toBe(2);
				expect(calls).toEqual(['create']);
			} finally {
				vi.useRealTimers();
			}
		});

		it('closes a document that was created after the operation was cancelled', async () => {
			let releaseCreate: (() => void) | null = null;
			const createGate = new Promise<void>((resolve) => {
				releaseCreate = resolve;
			});

			const { adapter, simulation, calls } = createAdapterHarness({
				onCreate: () => createGate.then(() => simulation.setDocumentPresent(true)),
			});

			const initializePromise = adapter.initialize();
			await new Promise((resolve) => setTimeout(resolve, 0));

			const destroyed = adapter.destroy();
			releaseCreate!();

			await expect(initializePromise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
			await destroyed;

			expect(calls).toEqual(['create', 'close']);
			expect(simulation.requestLog).toEqual([]);
		});

		it('bounds the document close after a successful dispose', async () => {
			vi.useFakeTimers();
			try {
				const { adapter, simulation } = createAdapterHarness({
					onClose: () => new Promise(() => {}),
				});

				await adapter.initialize();

				const disposePromise = adapter.dispose({ reason: 'idle' });
				await vi.advanceTimersByTimeAsync(10_000);

				await expect(disposePromise).resolves.toEqual({ disposed: true });
				expect(simulation.requestLog).toEqual(['initialize', 'dispose']);

				// The lifecycle queue must be unblocked after the bounded close.
				const secondDispose = adapter.dispose({ reason: 'idle' });
				await vi.advanceTimersByTimeAsync(10_000);
				await expect(secondDispose).resolves.toEqual({ disposed: true });
			} finally {
				vi.useRealTimers();
			}
		});

		it('resends engine.status once when the document survives a lost response', async () => {
			const { adapter, simulation } = createAdapterHarness();

			await adapter.initialize();
			simulation.failNextDeliveryWith(RECEIVING_END_ERROR);

			await expect(adapter.getStatus()).resolves.toEqual({
				status: 'ready',
				loadedModelIds: [],
			});
			expect(simulation.requestLog).toEqual(['initialize', 'status']);
		});

		it('bounds the repeated status discovery after a retryable failure', async () => {
			vi.useFakeTimers();
			try {
				let discoveryCalls = 0;
				const { adapter, simulation } = createAdapterHarness({
					discovery: {
						getContexts: () => {
							discoveryCalls += 1;

							if (discoveryCalls === 1) {
								return Promise.resolve([{ url: OFFSCREEN_URL }]);
							}

							return new Promise(() => {});
						},
					},
				});

				simulation.failNextDeliveryWith(RECEIVING_END_ERROR);

				const statusPromise = adapter.getStatus();
				const rejection = expect(statusPromise).rejects.toMatchObject({
					code: 'REQUEST_TIMEOUT',
				});

				await vi.advanceTimersByTimeAsync(5_000);
				await rejection;
			} finally {
				vi.useRealTimers();
			}
		});
	});
});

describe('createOffscreenEngineHostAdapter model operations', () => {
	const LOAD_REF = {
		modelId: 'en-es',
		revision: 'rev-1',
		sourceLanguage: 'en',
		targetLanguage: 'es',
	};

	it('forwards model and translation operations after retaining the context', async () => {
		const { adapter, simulation, calls } = createAdapterHarness();

		await expect(adapter.loadModel(LOAD_REF)).resolves.toEqual({
			modelId: 'en-es',
			reused: false,
		});
		await expect(
			adapter.translate({ modelIds: ['en-es'], segments: ['Hello'] }, { requestId: 'req-1' }),
		).resolves.toEqual({ segments: [{ index: 0, text: 'Hello', sentences: [] }] });
		await expect(adapter.cancelTranslation({ targetRequestId: 'req-1' })).resolves.toEqual({
			cancelled: true,
		});
		await expect(adapter.unloadModel({ modelId: 'en-es' })).resolves.toEqual({ unloaded: true });

		expect(calls).toEqual(['create']);
		expect(simulation.requestLog).toEqual([
			'loadModel:en-es',
			'translate',
			'cancelTranslation',
			'unloadModel',
		]);
	});

	it('passes the caller requestId as the engine.translate envelope requestId', async () => {
		const { adapter, simulation } = createAdapterHarness();

		await adapter.translate({ modelIds: ['en-es'], segments: ['Hello'] }, { requestId: 'req-1' });

		expect(simulation.translateRequestIds).toEqual(['req-1']);
	});

	it('retries a loadModel once after a retryable delivery failure', async () => {
		const { adapter, simulation } = createAdapterHarness();

		simulation.failNextDeliveryWith('message port closed');

		await expect(adapter.loadModel(LOAD_REF)).resolves.toEqual({
			modelId: 'en-es',
			reused: false,
		});
		expect(simulation.requestLog).toEqual(['loadModel:en-es']);
	});

	it('does not retry translate after a delivery failure', async () => {
		const { adapter, simulation } = createAdapterHarness();

		simulation.failNextDeliveryWith('message port closed');

		await expect(
			adapter.translate({ modelIds: ['en-es'], segments: ['Hello'] }),
		).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
		expect(simulation.requestLog).toEqual([]);
	});

	it('recreates the document after an operation failed with a missing receiver', async () => {
		const { adapter, simulation, calls } = createAdapterHarness();

		await adapter.initialize();
		simulation.setDocumentPresent(false);

		await expect(
			adapter.translate({ modelIds: ['en-es'], segments: ['Hello'] }),
		).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
		expect(simulation.requestLog).toEqual(['initialize']);

		await expect(adapter.translate({ modelIds: ['en-es'], segments: ['Hello'] })).resolves.toEqual({
			segments: [{ index: 0, text: 'Hello', sentences: [] }],
		});
		expect(simulation.requestLog).toEqual(['initialize', 'translate']);
		expect(calls).toEqual(['create', 'create']);
	});
});

describe('createOffscreenEngineHostAdapter destroy lease', () => {
	it('shares one session lease between concurrent engine operations', async () => {
		const simulation = createOffscreenSimulation();
		const session = {
			retain: vi.fn(async () => {}),
			release: vi.fn(async () => {}),
			isAlive: vi.fn(async () => true),
		};
		const adapter = createOffscreenEngineHostAdapter({
			channel: simulation.channel,
			session,
			contextUrl: OFFSCREEN_URL,
		});

		const payload = { modelIds: ['en-es'], segments: ['Hello'] };

		simulation.setDocumentPresent(true);

		await Promise.all([adapter.translate(payload), adapter.translate(payload)]);

		expect(session.retain).toHaveBeenCalledTimes(1);

		await adapter.destroy();

		expect(session.release).toHaveBeenCalledTimes(1);
	});

	it('releases its session lease on destroy so the document can close', async () => {
		const { adapter, calls } = createAdapterHarness();

		await adapter.initialize();
		expect(calls).toEqual(['create']);

		await adapter.destroy();

		expect(calls).toEqual(['create', 'close']);
	});

	it('keeps the document alive for other users when destroyed', async () => {
		const simulation = createOffscreenSimulation();
		const calls: string[] = [];
		const offscreenApi = {
			createDocument: async () => {
				calls.push('create');
				simulation.setDocumentPresent(true);
			},
			closeDocument: async () => {
				calls.push('close');
				simulation.setDocumentPresent(false);
			},
		};
		const discovery = {
			getContexts: async () =>
				simulation.isDocumentPresent() ? [{ documentUrl: OFFSCREEN_URL }] : [],
		};

		// Another subsystem (e.g. the decode relay) holds its own lease first.
		const sharedSession = createOffscreenDocumentSession({
			offscreenApi,
			discovery,
			contextUrl: OFFSCREEN_URL,
		});
		await sharedSession.retain();

		const adapter = createOffscreenEngineHostAdapter({
			channel: simulation.channel,
			session: sharedSession,
			offscreenApi,
			discovery,
			contextUrl: OFFSCREEN_URL,
		});

		await adapter.initialize();
		await adapter.destroy();

		// The adapter released its own lease, but the other user keeps the document.
		expect(calls).toEqual(['create']);
		expect(simulation.isDocumentPresent()).toBe(true);
	});

	it('does not release when destroy happens before any retain', async () => {
		const { adapter, calls } = createAdapterHarness();

		await adapter.destroy();

		expect(calls).toEqual([]);
	});
});
