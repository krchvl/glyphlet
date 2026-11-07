import { describe, expect, it, vi } from 'vitest';

import type { EngineStatusResult } from '@/shared/messaging';
import { createTransport } from '@/shared/transport';
import type { TransportChannel } from '@/shared/transport';
import { createMemoryBus } from '@/shared/transport/channels/memory';

import { createBackgroundController } from './background-controller';
import { allowAnySender } from './sender-policy';
import type { SenderPolicyMap } from '@/shared/transport';

// fakeBrowser cannot attach a sender to runtime.sendMessage, so the controller
// lifecycle tests use a permissive policy for the one type they round-trip.
const TEST_SENDER_POLICY = {
	'engine.status': allowAnySender,
} satisfies SenderPolicyMap;

describe('createBackgroundController', () => {
	describe('start', () => {
		it('registers the runtime messaging listener synchronously during start', () => {
			const addListener = vi.spyOn(browser.runtime.onMessage, 'addListener');
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
			});

			controller.start();

			expect(addListener).toHaveBeenCalledTimes(1);

			controller.destroy();
		});

		it('answers a request sent through the browser runtime', async () => {
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				registerHandlers: (router) => {
					router.registerHandler('engine.status', () => ({
						status: 'ready',
						loadedModelIds: ['deen'],
					}));
				},
			});

			controller.start();

			await expect(
				browser.runtime.sendMessage({
					protocolVersion: 1,
					type: 'engine.status',
					payload: {},
					requestId: 'req-1',
				}),
			).resolves.toMatchObject({
				protocolVersion: 1,
				type: 'response',
				requestId: 'req-1',
				payload: { success: true, data: { status: 'ready', loadedModelIds: ['deen'] } },
			});

			controller.destroy();
		});

		it('responds with UNKNOWN_MESSAGE_TYPE for a request type outside the contract', async () => {
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
			});

			controller.start();

			const response = await browser.runtime.sendMessage({
				protocolVersion: 1,
				type: 'made.up.type',
				payload: {},
				requestId: 'req-1',
			});

			expect(response).toMatchObject({
				type: 'response',
				requestId: 'req-1',
				payload: { success: false, error: { code: 'UNKNOWN_MESSAGE_TYPE' } },
			});

			controller.destroy();
		});

		it('is idempotent when started twice without destroy', () => {
			let onMessageCalls = 0;
			const countingChannel: TransportChannel = {
				send: () => new Promise(() => {}),
				onMessage: () => {
					onMessageCalls += 1;

					return () => {};
				},
			};
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				channel: countingChannel,
				registerHandlers: (router) => {
					router.registerHandler('engine.status', () => ({
						status: 'ready',
						loadedModelIds: [],
					}));
				},
			});

			controller.start();
			controller.start();

			expect(onMessageCalls).toBe(1);

			controller.destroy();
		});

		it('does not create a second router when start is called reentrantly during registration', () => {
			let onMessageCalls = 0;
			const countingChannel: TransportChannel = {
				send: () => new Promise(() => {}),
				onMessage: () => {
					onMessageCalls += 1;

					return () => {};
				},
			};
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				channel: countingChannel,
				registerHandlers: (router) => {
					router.registerHandler('engine.status', () => ({
						status: 'ready',
						loadedModelIds: [],
					}));
					controller.start();
				},
			});

			expect(() => controller.start()).not.toThrow();
			expect(onMessageCalls).toBe(1);

			controller.destroy();
		});

		it('keeps a clean state when transport creation fails and allows a retry', () => {
			let onMessageCalls = 0;
			const flakyChannel: TransportChannel = {
				send: () => new Promise(() => {}),
				onMessage: () => {
					onMessageCalls += 1;

					if (onMessageCalls === 1) {
						throw new Error('listener registration failed');
					}

					return () => {};
				},
			};
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				channel: flakyChannel,
			});

			expect(() => controller.start()).toThrowError('listener registration failed');
			expect(() => controller.start()).not.toThrow();

			controller.destroy();
		});

		it('destroys the router when handler registration fails and stays restartable', async () => {
			const bus = createMemoryBus();
			const client = createTransport(bus.connect());
			const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));
			let startCount = 0;
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				channel: bus.connect(),
				registerHandlers: (router) => {
					startCount += 1;
					router.registerHandler('engine.status', handler);

					if (startCount === 1) {
						throw new Error('service initialization failed');
					}
				},
			});

			expect(() => controller.start()).toThrowError('service initialization failed');

			controller.start();

			await expect(client.send('engine.status', {})).resolves.toEqual({
				status: 'ready',
				loadedModelIds: [],
			});
			expect(handler).toHaveBeenCalledTimes(1);
			expect(startCount).toBe(2);

			client.destroy();
			controller.destroy();
		});
	});

	describe('destroy', () => {
		it('supports destroy before start and repeated destroy calls', () => {
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
			});

			expect(() => {
				controller.destroy();
				controller.destroy();
			}).not.toThrow();
		});

		it('handles a request exactly once after a restart', async () => {
			const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));
			const controller = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				registerHandlers: (router) => {
					router.registerHandler('engine.status', handler);
				},
			});

			controller.start();
			controller.destroy();
			controller.start();

			await browser.runtime.sendMessage({
				protocolVersion: 1,
				type: 'engine.status',
				payload: {},
				requestId: 'req-1',
			});

			expect(handler).toHaveBeenCalledTimes(1);

			controller.destroy();
		});

		it('keeps two controller instances independent', async () => {
			const busA = createMemoryBus();
			const busB = createMemoryBus();
			const handlerA = vi.fn((): EngineStatusResult => ({
				status: 'ready',
				loadedModelIds: ['a'],
			}));
			const handlerB = vi.fn((): EngineStatusResult => ({
				status: 'ready',
				loadedModelIds: ['b'],
			}));

			const controllerA = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				channel: busA.connect(),
				registerHandlers: (router) => {
					router.registerHandler('engine.status', handlerA);
				},
			});
			const controllerB = createBackgroundController({
				senderPolicy: TEST_SENDER_POLICY,
				channel: busB.connect(),
				registerHandlers: (router) => {
					router.registerHandler('engine.status', handlerB);
				},
			});

			controllerA.start();
			controllerB.start();

			const clientA = createTransport(busA.connect());

			await expect(clientA.send('engine.status', {})).resolves.toEqual({
				status: 'ready',
				loadedModelIds: ['a'],
			});
			expect(handlerB).not.toHaveBeenCalled();

			clientA.destroy();
			controllerA.destroy();
			controllerB.destroy();
		});
	});
});
