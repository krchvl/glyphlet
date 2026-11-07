import { describe, expect, it } from 'vitest';

import { createProtocolError } from '@/shared/messaging';
import type { EngineStatusResult } from '@/shared/messaging';
import { createTransport } from '@/shared/transport';
import type { TransportChannel } from '@/shared/transport';
import { createMemoryBus, createMemoryChannelPair } from '@/shared/transport/channels/memory';

import { createMessageRouter } from './message-router';
import { allowAnySender } from './sender-policy';
import type { SenderPolicyMap } from '@/shared/transport';

const TEST_SENDER_POLICY = {
	'engine.status': allowAnySender,
	'model.check': allowAnySender,
	// The payload-validation tests exercise the validation errors, not the policy.
	'translation.start': allowAnySender,
} satisfies SenderPolicyMap;

function createReadyHandler(): () => EngineStatusResult {
	return () => ({ status: 'ready', loadedModelIds: ['deen'] });
}

async function sendRawMessage(
	channel: TransportChannel,
	message: unknown,
): Promise<Record<string, unknown>> {
	const response = await channel.send(message);

	return response as Record<string, unknown>;
}

describe('createMessageRouter', () => {
	describe('handler registration', () => {
		it('routes a request to the registered handler', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});
			const client = createTransport(bus.connect());

			router.registerHandler('engine.status', () => ({
				status: 'ready',
				loadedModelIds: ['deen'],
			}));

			await expect(client.send('engine.status', {})).resolves.toEqual({
				status: 'ready',
				loadedModelIds: ['deen'],
			});

			client.destroy();
			router.destroy();
		});

		it('throws when a handler is registered twice for the same type', () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});

			router.registerHandler('engine.status', createReadyHandler());

			expect(() => router.registerHandler('engine.status', createReadyHandler())).toThrowError(
				/already registered/,
			);

			router.destroy();
		});

		it('stops answering for a type after the handler is unsubscribed', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});
			const client = createTransport(bus.connect());

			const unsubscribe = router.registerHandler('engine.status', createReadyHandler());
			unsubscribe();

			await expect(client.send('engine.status', {})).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
			});

			client.destroy();
			router.destroy();
		});

		it('propagates a ProtocolError from the handler unchanged', async () => {
			const [clientChannel, routerChannel] = createMemoryChannelPair();
			const router = createMessageRouter({
				channel: routerChannel,
				senderPolicy: TEST_SENDER_POLICY,
			});
			const client = createTransport(clientChannel);

			router.registerHandler('model.check', () => {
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
			router.destroy();
		});

		it('converts an unexpected handler error into INTERNAL_ERROR without leaking details', async () => {
			const [clientChannel, routerChannel] = createMemoryChannelPair();
			const router = createMessageRouter({
				channel: routerChannel,
				senderPolicy: TEST_SENDER_POLICY,
			});
			const client = createTransport(clientChannel);

			router.registerHandler('engine.status', () => {
				throw new Error('secret engine details');
			});

			const error = await client.send('engine.status', {}).then(
				() => null,
				(rejection) => rejection,
			);

			expect(error).toMatchObject({ code: 'INTERNAL_ERROR', retryable: false });
			expect(error.message).not.toContain('secret');

			client.destroy();
			router.destroy();
		});
	});

	describe('incoming message validation', () => {
		it('responds with UNKNOWN_MESSAGE_TYPE for a type outside the contract', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});
			const rawClient = bus.connect();

			const response = await sendRawMessage(rawClient, {
				protocolVersion: 1,
				type: 'made.up.type',
				payload: {},
				requestId: 'req-1',
			});

			expect(response).toMatchObject({
				protocolVersion: 1,
				type: 'response',
				requestId: 'req-1',
				payload: { success: false, error: { code: 'UNKNOWN_MESSAGE_TYPE' } },
			});

			router.destroy();
		});

		it('ignores a broken envelope without a usable requestId', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});
			const rawClient = bus.connect();

			const response = await rawClient.send({
				protocolVersion: 1,
				type: 'engine.status',
				payload: {},
			});

			expect(response).toBeUndefined();

			router.destroy();
		});

		it('responds with UNSUPPORTED_PROTOCOL_VERSION for an unsupported version', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});
			const rawClient = bus.connect();

			const response = await sendRawMessage(rawClient, {
				protocolVersion: 99,
				type: 'engine.status',
				payload: {},
				requestId: 'req-2',
			});

			expect(response).toMatchObject({
				type: 'response',
				requestId: 'req-2',
				payload: { success: false, error: { code: 'UNSUPPORTED_PROTOCOL_VERSION' } },
			});

			router.destroy();
		});

		it('responds with INVALID_PAYLOAD for a valid envelope with a broken payload', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});
			const rawClient = bus.connect();

			const response = await sendRawMessage(rawClient, {
				protocolVersion: 1,
				type: 'translation.start',
				payload: {
					tabId: 'main',
					sourceLanguage: 'en',
					targetLanguage: 'de',
					text: 'Hello',
				},
				requestId: 'req-3',
			});

			expect(response).toMatchObject({
				type: 'response',
				requestId: 'req-3',
				payload: { success: false, error: { code: 'INVALID_PAYLOAD' } },
			});

			router.destroy();
		});
	});

	describe('event publishing', () => {
		it('delivers a published event to subscribed clients', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});
			const client = createTransport(bus.connect());
			const received: unknown[] = [];

			client.onEvent('model.download.progress', (payload) => {
				received.push(payload);
			});

			await router.publish('model.download.progress', {
				operationId: 'op-1',
				modelId: 'en-es',
				downloadedBytes: 1024,
				totalBytes: 4096,
				percentage: 25,
				stage: 'downloading',
			});

			expect(received).toEqual([
				{
					operationId: 'op-1',
					modelId: 'en-es',
					downloadedBytes: 1024,
					totalBytes: 4096,
					percentage: 25,
					stage: 'downloading',
				},
			]);

			client.destroy();
			router.destroy();
		});

		it('throws when publishing after destroy', async () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});

			router.destroy();

			await expect(
				router.publish('model.download.completed', { operationId: 'op-1', modelId: 'en-es' }),
			).rejects.toThrow('MessageRouter has been destroyed.');
		});
	});

	describe('destroy', () => {
		it('throws when registering a handler after destroy', () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});

			router.destroy();

			expect(() => router.registerHandler('engine.status', createReadyHandler())).toThrowError(
				'MessageRouter has been destroyed.',
			);
		});

		it('is idempotent when called twice', () => {
			const bus = createMemoryBus();
			const router = createMessageRouter({
				channel: bus.connect(),
				senderPolicy: TEST_SENDER_POLICY,
			});

			expect(() => {
				router.destroy();
				router.destroy();
			}).not.toThrow();
		});
	});
});
