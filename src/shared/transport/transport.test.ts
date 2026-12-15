import { describe, expect, it, vi } from 'vitest';

import { createProtocolError } from '@/shared/messaging';
import type {
	EngineStatusChangedEvent,
	EngineStatusResult,
	ModelCheckResult,
	ModelDownloadProgressEvent,
} from '@/shared/messaging';

import { createMemoryBus, createMemoryChannelPair } from './testing';
import { TransportDeliveryError } from './transport';
import { DEFAULT_REQUEST_TIMEOUTS_MS, createTransport } from './transport';
import type { TransportChannel, TransportChannelListener } from './transport';

function createResponse(requestId: string, data: unknown): unknown {
	return {
		protocolVersion: 1,
		type: 'response',
		requestId,
		payload: { success: true, data },
	};
}

function createFakeChannel(options: { sendResult?: Promise<unknown> } = {}) {
	const listeners: TransportChannelListener[] = [];
	const sentMessages: unknown[] = [];

	const channel: TransportChannel = {
		send(message) {
			sentMessages.push(message);

			if (options.sendResult) {
				return options.sendResult;
			}

			return new Promise(() => {});
		},
		onMessage(listener) {
			listeners.push(listener);

			return () => {
				listeners.splice(listeners.indexOf(listener), 1);
			};
		},
	};

	function dispatch(
		message: unknown,
		sender?: unknown,
		respond: (response: unknown) => void = () => {},
	): boolean {
		const listener = listeners[0];

		if (!listener) {
			return false;
		}

		return listener(message, sender ?? undefined, respond) === true;
	}

	function deliver(message: unknown, respond: (response: unknown) => void = () => {}): void {
		for (const listener of [...listeners]) {
			listener(message, undefined, respond);
		}
	}

	return { channel, sentMessages, dispatch, deliver };
}

describe('createTransport', () => {
	describe('request-response', () => {
		it('resolves send() with the response data', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			server.onRequest('engine.status', () => ({ status: 'ready', loadedModelIds: ['deen'] }));

			const result = await client.send('engine.status', {});

			expect(result).toEqual({ status: 'ready', loadedModelIds: ['deen'] });

			client.destroy();
			server.destroy();
		});

		it('rejects a duplicate explicit requestId without disturbing the original request', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			server.onRequest('engine.status', () => ({ status: 'ready', loadedModelIds: ['deen'] }));

			const first = client.send('engine.status', {}, { requestId: 'duplicate-1' });

			await expect(
				client.send('engine.status', {}, { requestId: 'duplicate-1' }),
			).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });

			await expect(first).resolves.toEqual({ status: 'ready', loadedModelIds: ['deen'] });

			client.destroy();
			server.destroy();
		});

		it('correlates concurrent requests independently of response order', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			server.onRequest('model.check', async (payload) => {
				if (payload.modelId === 'slow-model') {
					await new Promise((resolve) => setTimeout(resolve, 20));
				}

				return { modelId: payload.modelId, available: true, status: 'installed' };
			});

			const slowPromise = client.send('model.check', { modelId: 'slow-model' });
			const fastPromise = client.send('model.check', { modelId: 'fast-model' });

			expect((await fastPromise).modelId).toBe('fast-model');

			const slowResult = await slowPromise;

			expect(slowResult.modelId).toBe('slow-model');

			client.destroy();
			server.destroy();
		});

		it('correlates a large batch of concurrent requests and stays consistent afterwards', async () => {
			const [rawClientChannel, serverChannel] = createMemoryChannelPair();
			const sentRequests: { requestId: string }[] = [];
			let clientListener: TransportChannelListener = () => false;

			const clientChannel: TransportChannel = {
				send(message) {
					sentRequests.push(message as { requestId: string });

					return rawClientChannel.send(message);
				},
				onMessage(listener) {
					clientListener = listener;

					return rawClientChannel.onMessage(listener);
				},
			};

			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			const REQUEST_COUNT = 25;
			const resolvers = new Map<string, (data: ModelCheckResult) => void>();

			server.onRequest('model.check', (payload) => {
				return new Promise<ModelCheckResult>((resolve) => {
					resolvers.set(payload.modelId, resolve);
				});
			});
			server.onRequest('engine.status', () => ({ status: 'ready', loadedModelIds: [] }));

			const sendPromises = Array.from({ length: REQUEST_COUNT }, (_, index) =>
				client.send('model.check', { modelId: `model-${index}` }),
			);

			const requestIds = sentRequests.map((message) => message.requestId);

			expect(new Set(requestIds).size).toBe(REQUEST_COUNT);

			await new Promise((resolve) => setTimeout(resolve, 0));

			for (let index = REQUEST_COUNT - 1; index >= 0; index -= 1) {
				const resolve = resolvers.get(`model-${index}`);

				resolve?.({ modelId: `model-${index}`, available: true, status: 'installed' });
			}

			const results = await Promise.all(sendPromises);

			expect(results).toEqual(
				Array.from({ length: REQUEST_COUNT }, (_, index) => ({
					modelId: `model-${index}`,
					available: true,
					status: 'installed',
				})),
			);

			for (const requestId of requestIds) {
				clientListener(
					createResponse(requestId, { modelId: 'stale', available: false, status: 'missing' }),
					undefined,
					() => {},
				);
			}

			const status = await client.send('engine.status', {});

			expect(status.status).toBe('ready');

			client.destroy();
			server.destroy();
		});

		it('ignores a response with an unknown requestId', async () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			const sendPromise = client.send('engine.status', {});
			const request = fake.sentMessages[0] as { requestId: string };

			fake.deliver(createResponse('unknown-request', { status: 'ready', loadedModelIds: [] }));
			fake.deliver(createResponse(request.requestId, { status: 'ready', loadedModelIds: [] }));

			await expect(sendPromise).resolves.toEqual({ status: 'ready', loadedModelIds: [] });

			client.destroy();
		});

		it('rejects when the response data violates the request contract', async () => {
			const bus = createMemoryBus();
			const client = createTransport(bus.connect());
			const rogue = bus.connect();

			rogue.onMessage((message, _sender, respond) => {
				const requestId = (message as { requestId?: unknown }).requestId;

				if (typeof requestId === 'string') {
					respond(createResponse(requestId, { modelId: 42 }));
				}

				return true;
			});

			await expect(client.send('model.check', { modelId: 'deen' })).rejects.toMatchObject({
				code: 'INVALID_PAYLOAD',
			});

			client.destroy();
		});

		it('rejects with TRANSPORT_ERROR when the channel resolves without a response', async () => {
			const fake = createFakeChannel({ sendResult: Promise.resolve(undefined) });
			const client = createTransport(fake.channel);

			await expect(client.send('engine.status', {})).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
			});

			client.destroy();
		});

		it('maps a channel failure to a retryable TRANSPORT_ERROR', async () => {
			const fake = createFakeChannel({ sendResult: Promise.reject(new Error('channel gone')) });
			const client = createTransport(fake.channel);

			await expect(client.send('engine.status', {})).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
				retryable: true,
			});

			client.destroy();
		});

		it.each([
			['context-unavailable', true],
			['response-channel-closed', true],
			['context-invalidated', false],
			['unknown', false],
		] as const)(
			'maps a %s delivery failure to a TRANSPORT_ERROR with retryable %s',
			async (kind, retryable) => {
				const fake = createFakeChannel({
					sendResult: Promise.reject(
						new TransportDeliveryError('chrome', kind, new Error('delivery failed')),
					),
				});
				const client = createTransport(fake.channel);

				await expect(client.send('engine.status', {})).rejects.toMatchObject({
					code: 'TRANSPORT_ERROR',
					retryable,
					details: { failureKind: kind },
				});

				client.destroy();
			},
		);
	});

	describe('timeouts', () => {
		it('rejects with REQUEST_TIMEOUT and ignores a late response', async () => {
			vi.useFakeTimers();
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			const sendPromise = client.send('engine.status', {}, { timeoutMs: 5_000 });
			const request = fake.sentMessages[0] as { requestId: string };

			vi.advanceTimersByTime(5_000);

			await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });

			fake.deliver(createResponse(request.requestId, { status: 'ready', loadedModelIds: [] }));

			client.destroy();
			vi.useRealTimers();
		});

		it('applies the default timeout of the request type', async () => {
			vi.useFakeTimers();
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			const sendPromise = client.send('model.check', { modelId: 'deen' });

			vi.advanceTimersByTime(5_000);

			await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });

			client.destroy();
			vi.useRealTimers();
		});

		it('uses the documented budgets for translation requests', () => {
			expect(DEFAULT_REQUEST_TIMEOUTS_MS['translation.start']).toBe(300_000);
			expect(DEFAULT_REQUEST_TIMEOUTS_MS['translation.text.start']).toBe(300_000);
			expect(DEFAULT_REQUEST_TIMEOUTS_MS['translation.text.cancel']).toBe(5_000);
		});

		it('does not time out model.download requests by default', async () => {
			vi.useFakeTimers();
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			const sendPromise = client.send('model.download', { modelId: 'deen' });

			vi.advanceTimersByTime(10 * 60_000);

			const outcome = await Promise.race([
				sendPromise.then(
					() => 'settled',
					() => 'settled',
				),
				Promise.resolve('pending'),
			]);

			expect(outcome).toBe('pending');

			client.destroy();
			vi.useRealTimers();
		});
	});

	describe('cancellation', () => {
		it('rejects with REQUEST_CANCELLED when the signal aborts after sending', async () => {
			vi.useFakeTimers();
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);
			const controller = new AbortController();

			const sendPromise = client.send('engine.status', {}, { signal: controller.signal });

			controller.abort();

			await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
			expect(vi.getTimerCount()).toBe(0);

			client.destroy();
			vi.useRealTimers();
		});

		it('rejects with REQUEST_CANCELLED without sending when the signal is already aborted', async () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);
			const controller = new AbortController();

			controller.abort();

			await expect(
				client.send('engine.status', {}, { signal: controller.signal }),
			).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
			expect(fake.sentMessages).toHaveLength(0);

			client.destroy();
		});

		it('cancels all requests sharing one signal', async () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);
			const controller = new AbortController();

			const first = client.send('engine.status', {}, { signal: controller.signal });
			const second = client.send('engine.status', {}, { signal: controller.signal });

			controller.abort();

			await expect(first).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
			await expect(second).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

			client.destroy();
		});

		it('keeps a completed request resolved and cleans up abort handling when the signal aborts afterwards', async () => {
			vi.useFakeTimers();
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);
			const controller = new AbortController();
			const removeAbortListener = vi.spyOn(controller.signal, 'removeEventListener');

			const sendPromise = client.send('engine.status', {}, { signal: controller.signal });
			const request = fake.sentMessages[0] as { requestId: string };

			fake.deliver(createResponse(request.requestId, { status: 'ready', loadedModelIds: [] }));

			await expect(sendPromise).resolves.toEqual({ status: 'ready', loadedModelIds: [] });
			expect(removeAbortListener).toHaveBeenCalledWith('abort', expect.any(Function));
			expect(vi.getTimerCount()).toBe(0);

			controller.abort();

			expect(fake.sentMessages).toHaveLength(1);

			fake.deliver(
				createResponse(request.requestId, { status: 'initializing', loadedModelIds: [] }),
			);

			client.destroy();
			vi.useRealTimers();
		});

		it('keeps an independent event subscription alive after cancelling a request', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);
			const controller = new AbortController();

			server.onRequest('model.download', () => new Promise(() => {}));
			server.onRequest('engine.status', () => ({ status: 'ready', loadedModelIds: [] }));

			const received: ModelDownloadProgressEvent[] = [];
			client.onEvent('model.download.progress', (payload) => {
				received.push(payload);
			});

			const sendPromise = client.send(
				'model.download',
				{ modelId: 'deen' },
				{
					signal: controller.signal,
				},
			);

			await server.publish('model.download.progress', {
				operationId: 'op-1',
				modelId: 'deen',
				downloadedBytes: 512,
				stage: 'downloading',
			});

			expect(received).toEqual([
				{ operationId: 'op-1', modelId: 'deen', downloadedBytes: 512, stage: 'downloading' },
			]);

			controller.abort();

			await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

			await server.publish('model.download.progress', {
				operationId: 'op-1',
				modelId: 'deen',
				downloadedBytes: 1024,
				stage: 'verifying',
			});

			expect(received).toHaveLength(2);
			expect(received[1]?.downloadedBytes).toBe(1024);
			expect(received[1]?.stage).toBe('verifying');

			const status = await client.send('engine.status', {});

			expect(status.status).toBe('ready');

			client.destroy();
			server.destroy();
		});
	});

	describe('incoming request handling', () => {
		it('responds with UNSUPPORTED_PROTOCOL_VERSION for an unsupported version', () => {
			const fake = createFakeChannel();
			const transport = createTransport(fake.channel);

			const willRespond = fake.dispatch({
				protocolVersion: 99,
				type: 'engine.status',
				payload: {},
				requestId: 'req-1',
			});

			expect(willRespond).toBe(true);

			transport.destroy();
		});

		it('responds with UNKNOWN_MESSAGE_TYPE for a type outside the contract', () => {
			const fake = createFakeChannel();
			const transport = createTransport(fake.channel);

			const willRespond = fake.dispatch({
				protocolVersion: 1,
				type: 'made.up.type',
				payload: {},
				requestId: 'req-1',
			});

			expect(willRespond).toBe(true);

			transport.destroy();
		});

		it('responds with INVALID_PAYLOAD for a broken payload without calling the handler', () => {
			const fake = createFakeChannel();
			const transport = createTransport(fake.channel);
			const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

			transport.onRequest('engine.status', handler);

			const willRespond = fake.dispatch({
				protocolVersion: 1,
				type: 'engine.status',
				payload: { stray: true },
				requestId: 'req-1',
			});

			expect(willRespond).toBe(true);
			expect(handler).not.toHaveBeenCalled();

			transport.destroy();
		});

		it('stays silent for a request without a requestId', () => {
			const fake = createFakeChannel();
			const transport = createTransport(fake.channel);

			const willRespond = fake.dispatch({
				protocolVersion: 1,
				type: 'engine.status',
				payload: {},
			});

			expect(willRespond).toBe(false);

			transport.destroy();
		});

		it('stays silent for a known request type without a registered handler', () => {
			const fake = createFakeChannel();
			const transport = createTransport(fake.channel);

			const willRespond = fake.dispatch({
				protocolVersion: 1,
				type: 'engine.status',
				payload: {},
				requestId: 'req-1',
			});

			expect(willRespond).toBe(false);

			transport.destroy();
		});

		it('stays silent for a non-record message', () => {
			const fake = createFakeChannel();
			const transport = createTransport(fake.channel);

			expect(fake.dispatch(42)).toBe(false);

			transport.destroy();
		});

		it('lets only the context with a matching handler answer a request', async () => {
			const bus = createMemoryBus();
			const client = createTransport(bus.connect());
			const server = createTransport(bus.connect());
			const bystander = createTransport(bus.connect());

			server.onRequest('model.check', async (payload) => {
				await Promise.resolve();

				return { modelId: payload.modelId, available: true, status: 'installed' };
			});

			const result = await client.send('model.check', { modelId: 'deen' });

			expect(result).toEqual({ modelId: 'deen', available: true, status: 'installed' });

			client.destroy();
			server.destroy();
			bystander.destroy();
		});

		it('rejects with TRANSPORT_ERROR when no context claims the request', async () => {
			const bus = createMemoryBus();
			const client = createTransport(bus.connect());
			const bystander = createTransport(bus.connect());

			await expect(client.send('engine.status', {})).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
			});

			client.destroy();
			bystander.destroy();
		});

		it('propagates a ProtocolError from the handler unchanged', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			server.onRequest('model.check', () => {
				throw createProtocolError('MODEL_NOT_FOUND', 'Model is not installed.', {
					retryable: false,
				});
			});

			await expect(client.send('model.check', { modelId: 'deen' })).rejects.toMatchObject({
				code: 'MODEL_NOT_FOUND',
				message: 'Model is not installed.',
				retryable: false,
			});

			client.destroy();
			server.destroy();
		});

		it('converts an unexpected handler error into INTERNAL_ERROR without leaking details', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			server.onRequest('engine.status', () => {
				throw new Error('secret engine details');
			});

			const error = await client.send('engine.status', {}).then(
				() => null,
				(rejection) => rejection,
			);

			expect(error).toMatchObject({ code: 'INTERNAL_ERROR', retryable: false });
			expect(error.message).not.toContain('secret');

			client.destroy();
			server.destroy();
		});

		it('throws when a handler is registered twice for the same type', () => {
			const fake = createFakeChannel();
			const transport = createTransport(fake.channel);

			transport.onRequest('engine.status', () => ({ status: 'ready', loadedModelIds: [] }));

			expect(() => {
				transport.onRequest('engine.status', () => ({ status: 'ready', loadedModelIds: [] }));
			}).toThrowError(/already registered/);

			transport.destroy();
		});

		it('allows re-registering a handler after unsubscribing', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			const unsubscribe = server.onRequest('engine.status', () => ({
				status: 'ready',
				loadedModelIds: [],
			}));
			unsubscribe();

			server.onRequest('engine.status', () => ({ status: 'initializing', loadedModelIds: [] }));

			const result = await client.send('engine.status', {});

			expect(result).toEqual({ status: 'initializing', loadedModelIds: [] });

			client.destroy();
			server.destroy();
		});
	});

	describe('events', () => {
		it('delivers published events to subscribers', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			const received: EngineStatusChangedEvent[] = [];
			client.onEvent('engine.status.changed', (payload) => {
				received.push(payload);
			});

			await server.publish('engine.status.changed', {
				status: 'ready',
				loadedModelIds: ['deen'],
			});

			expect(received).toEqual([{ status: 'ready', loadedModelIds: ['deen'] }]);

			client.destroy();
			server.destroy();
		});

		it('stops delivering events after unsubscribe', async () => {
			const [clientChannel, serverChannel] = createMemoryChannelPair();
			const client = createTransport(clientChannel);
			const server = createTransport(serverChannel);

			const received: EngineStatusChangedEvent[] = [];
			const unsubscribe = client.onEvent('engine.status.changed', (payload) => {
				received.push(payload);
			});
			unsubscribe();

			await server.publish('engine.status.changed', {
				status: 'ready',
				loadedModelIds: ['deen'],
			});

			expect(received).toEqual([]);

			client.destroy();
			server.destroy();
		});

		it('resolves publish() even when delivery fails', async () => {
			const fake = createFakeChannel({ sendResult: Promise.reject(new Error('channel gone')) });
			const transport = createTransport(fake.channel);

			await expect(
				transport.publish('engine.status.changed', { status: 'ready', loadedModelIds: [] }),
			).resolves.toBeUndefined();

			transport.destroy();
		});

		it('ignores invalid and unknown event messages', () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			const received: EngineStatusChangedEvent[] = [];
			client.onEvent('engine.status.changed', (payload) => {
				received.push(payload);
			});

			fake.deliver({ protocolVersion: 1, type: 'made.up.event' });
			fake.deliver({
				protocolVersion: 1,
				type: 'engine.status.changed',
				payload: { broken: true },
				eventId: 'event-1',
				timestamp: 1,
			});

			expect(received).toEqual([]);

			client.destroy();
		});
	});

	describe('destroy', () => {
		it('rejects pending requests with REQUEST_CANCELLED', async () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			const sendPromise = client.send('engine.status', {});
			client.destroy();

			await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		});

		it('is idempotent when called twice', () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			expect(() => {
				client.destroy();
				client.destroy();
			}).not.toThrow();
		});

		it('rejects send() and publish() after destroy', async () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			client.destroy();

			await expect(client.send('engine.status', {})).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
			});
			await expect(
				client.publish('engine.status.changed', { status: 'ready', loadedModelIds: [] }),
			).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
		});

		it('stops dispatching messages after destroy', () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);
			const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

			client.onRequest('engine.status', handler);
			client.destroy();

			expect(
				fake.dispatch({ protocolVersion: 1, type: 'engine.status', payload: {}, requestId: 'r1' }),
			).toBe(false);
			expect(handler).not.toHaveBeenCalled();
		});

		it('throws when registering handlers or listeners after destroy', () => {
			const fake = createFakeChannel();
			const client = createTransport(fake.channel);

			client.destroy();

			expect(() =>
				client.onRequest('engine.status', () => ({ status: 'ready', loadedModelIds: [] })),
			).toThrow();
			expect(() => client.onEvent('engine.status.changed', () => {})).toThrow();
		});
	});
});

describe('createTransport sender policy', () => {
	const INTERNAL_SENDER = {
		extensionId: 'extension-id',
		origin: 'chrome-extension://extension-id',
	};

	function flushAsync(): Promise<void> {
		return new Promise((resolve) => setTimeout(resolve, 0));
	}

	it('denies a request type without a policy entry when a policy map is configured', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, { senderPolicy: {} });
		const respond = vi.fn();
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		const claimed = fake.dispatch(
			{ protocolVersion: 1, type: 'engine.status', payload: {}, requestId: 'r1' },
			INTERNAL_SENDER,
			respond,
		);

		expect(claimed).toBe(false);
		expect(handler).not.toHaveBeenCalled();
		expect(respond).not.toHaveBeenCalled();
	});

	it('denies other request types when only some types have policy entries', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, {
			senderPolicy: { 'engine.initialize': () => true },
		});
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		const claimed = fake.dispatch(
			{ protocolVersion: 1, type: 'engine.status', payload: {}, requestId: 'r1' },
			INTERNAL_SENDER,
			() => {},
		);

		expect(claimed).toBe(false);
		expect(handler).not.toHaveBeenCalled();
	});

	it('denies when the policy entry rejects the sender', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, {
			senderPolicy: { 'engine.status': () => false },
		});
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		const claimed = fake.dispatch(
			{ protocolVersion: 1, type: 'engine.status', payload: {}, requestId: 'r1' },
			INTERNAL_SENDER,
			() => {},
		);

		expect(claimed).toBe(false);
		expect(handler).not.toHaveBeenCalled();
	});

	it('denies requests without a sender when the policy requires a known sender', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, {
			senderPolicy: { 'engine.status': (sender) => sender !== undefined },
		});
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		const claimed = fake.dispatch(
			{ protocolVersion: 1, type: 'engine.status', payload: {}, requestId: 'r1' },
			undefined,
			() => {},
		);

		expect(claimed).toBe(false);
		expect(handler).not.toHaveBeenCalled();
	});

	it('invokes the handler with the request sender when the policy allows it', async () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, {
			senderPolicy: { 'engine.status': (sender) => sender?.extensionId === 'extension-id' },
		});
		const respond = vi.fn();
		let receivedSender: unknown = 'not-delivered';

		server.onRequest('engine.status', (_payload, context) => {
			receivedSender = context.sender;

			return { status: 'ready', loadedModelIds: [] };
		});

		const claimed = fake.dispatch(
			{ protocolVersion: 1, type: 'engine.status', payload: {}, requestId: 'r1' },
			INTERNAL_SENDER,
			respond,
		);

		expect(claimed).toBe(true);

		await flushAsync();

		expect(receivedSender).toEqual(INTERNAL_SENDER);
		expect(respond).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: { success: true, data: { status: 'ready', loadedModelIds: [] } },
			}),
		);
	});

	it('answers allowed requests with handler errors, not policy silence', async () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, {
			senderPolicy: { 'engine.status': () => true },
		});
		const respond = vi.fn();

		server.onRequest('engine.status', () => {
			throw createProtocolError('ENGINE_NOT_READY', 'Engine is not ready.');
		});

		const claimed = fake.dispatch(
			{ protocolVersion: 1, type: 'engine.status', payload: {}, requestId: 'r1' },
			INTERNAL_SENDER,
			respond,
		);

		expect(claimed).toBe(true);

		await flushAsync();

		expect(respond).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: {
					success: false,
					error: expect.objectContaining({ code: 'ENGINE_NOT_READY' }),
				},
			}),
		);
	});

	it('denies a contract request type in silence regardless of payload validity', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, { senderPolicy: {} });
		const respond = vi.fn();
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		fake.dispatch(
			{
				protocolVersion: 1,
				type: 'engine.status',
				payload: { broken: 'payload' },
				requestId: 'r1',
			},
			INTERNAL_SENDER,
			respond,
		);

		expect(respond).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});

	it('denies a restricted type in silence even with an unsupported protocol version', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, {
			senderPolicy: { 'engine.status': () => false },
		});
		const respond = vi.fn();
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		fake.dispatch(
			{ protocolVersion: 99, type: 'engine.status', payload: {}, requestId: 'r1' },
			INTERNAL_SENDER,
			respond,
		);

		expect(respond).not.toHaveBeenCalled();
		expect(handler).not.toHaveBeenCalled();
	});

	it('still answers UNKNOWN_MESSAGE_TYPE for unknown types from denied senders', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, { senderPolicy: {} });
		const respond = vi.fn();
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		fake.dispatch(
			{ protocolVersion: 1, type: 'made.up.type', payload: {}, requestId: 'r1' },
			INTERNAL_SENDER,
			respond,
		);

		expect(respond).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: {
					success: false,
					error: expect.objectContaining({ code: 'UNKNOWN_MESSAGE_TYPE' }),
				},
			}),
		);
		expect(handler).not.toHaveBeenCalled();
	});

	it('answers a permitted sender with INVALID_PAYLOAD for a broken payload', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, {
			senderPolicy: { 'engine.status': () => true },
		});
		const respond = vi.fn();
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));

		server.onRequest('engine.status', handler);

		fake.dispatch(
			{
				protocolVersion: 1,
				type: 'engine.status',
				payload: { broken: 'payload' },
				requestId: 'r1',
			},
			INTERNAL_SENDER,
			respond,
		);

		expect(respond).toHaveBeenCalledWith(
			expect.objectContaining({
				payload: { success: false, error: expect.objectContaining({ code: 'INVALID_PAYLOAD' }) },
			}),
		);
	});

	it('leaves events and responses unaffected by the policy', () => {
		const fake = createFakeChannel();
		const server = createTransport(fake.channel, { senderPolicy: {} });
		const events: EngineStatusChangedEvent[] = [];

		server.onEvent('engine.status.changed', (event) => events.push(event));

		fake.deliver({
			protocolVersion: 1,
			type: 'engine.status.changed',
			eventId: 'e1',
			timestamp: Date.now(),
			payload: { status: 'ready', loadedModelIds: [] },
		});
		fake.deliver(createResponse('r1', { status: 'ready', loadedModelIds: [] }));

		expect(events).toHaveLength(1);
	});
});
