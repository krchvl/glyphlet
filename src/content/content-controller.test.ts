import { describe, expect, it, vi } from 'vitest';

import { createProtocolError } from '@/shared/messaging';
import type { TranslationRestoreResult } from '@/shared/messaging';
import { createTransport, TransportDeliveryError } from '@/shared/transport';
import type { DeliveryFailureKind, TransportChannel } from '@/shared/transport';
import { createMemoryBus } from '@/shared/transport/channels/memory';

import { createContentController } from './content-controller';

function createUnavailableChannel(kind: DeliveryFailureKind): TransportChannel {
	return {
		send: () =>
			Promise.reject(
				new TransportDeliveryError('chrome', kind, new Error('Receiving end does not exist.')),
			),
		onMessage: () => () => {},
	};
}

describe('createContentController', () => {
	describe('start', () => {
		it('registers the runtime messaging listener synchronously during start', () => {
			const addListener = vi.spyOn(browser.runtime.onMessage, 'addListener');
			const controller = createContentController();

			controller.start();

			expect(addListener).toHaveBeenCalledTimes(1);

			controller.destroy();
		});

		it('answers a request delivered through the browser runtime', async () => {
			const controller = createContentController({
				registerHandlers: (registration) => {
					registration.registerHandler('translation.restore', () => ({ restored: true }));
				},
			});

			controller.start();

			await expect(
				browser.runtime.sendMessage({
					protocolVersion: 1,
					type: 'translation.restore',
					payload: { tabId: 1 },
					requestId: 'req-1',
				}),
			).resolves.toMatchObject({
				protocolVersion: 1,
				type: 'response',
				requestId: 'req-1',
				payload: { success: true, data: { restored: true } },
			});

			controller.destroy();
		});

		it('throws when started twice without destroy', () => {
			const controller = createContentController();

			controller.start();

			expect(() => controller.start()).toThrowError(/already been started/);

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
			const controller = createContentController({ channel: flakyChannel });

			expect(() => controller.start()).toThrowError('listener registration failed');
			expect(() => controller.start()).not.toThrow();

			controller.destroy();
		});

		it('drops partial registrations when registration fails and stays restartable', async () => {
			const bus = createMemoryBus();
			const peer = createTransport(bus.connect());
			const handler = vi.fn((): TranslationRestoreResult => ({ restored: true }));
			const listener = vi.fn();
			const progressPayload = {
				requestId: 'req-1',
				tabId: 1,
				completed: 1,
				total: 2,
				percentage: 50,
				stage: 'translating',
			} as const;
			let startCount = 0;
			const controller = createContentController({
				channel: bus.connect(),
				registerHandlers: (registration) => {
					startCount += 1;

					if (startCount === 1) {
						registration.registerHandler('translation.restore', handler);
						registration.onEvent('translation.progress', listener);

						throw new Error('feature initialization failed');
					}

					registration.registerHandler('translation.restore', handler);
				},
			});

			expect(() => controller.start()).toThrowError('feature initialization failed');

			await expect(peer.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
			});
			await peer.publish('translation.progress', progressPayload);
			expect(listener).not.toHaveBeenCalled();

			controller.start();

			await expect(peer.send('translation.restore', { tabId: 1 })).resolves.toEqual({
				restored: true,
			});
			expect(handler).toHaveBeenCalledTimes(1);

			await peer.publish('translation.progress', progressPayload);
			expect(listener).not.toHaveBeenCalled();

			peer.destroy();
			controller.destroy();
		});
	});

	describe('not running', () => {
		it('rejects send before start and after destroy', async () => {
			const controller = createContentController();

			await expect(controller.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
				message: 'Content controller is not running.',
			});

			controller.start();
			controller.destroy();

			await expect(controller.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
			});
		});

		it('throws when registering handlers or subscribing to events while not running', () => {
			const controller = createContentController();
			const handler = (): TranslationRestoreResult => ({ restored: true });
			const listener = vi.fn();

			expect(() => controller.registerHandler('translation.restore', handler)).toThrowError(
				'Content controller is not running.',
			);
			expect(() => controller.onEvent('translation.progress', listener)).toThrowError(
				'Content controller is not running.',
			);

			controller.start();
			controller.destroy();

			expect(() => controller.registerHandler('translation.restore', handler)).toThrowError(
				'Content controller is not running.',
			);
			expect(() => controller.onEvent('translation.progress', listener)).toThrowError(
				'Content controller is not running.',
			);
		});
	});

	describe('send', () => {
		it('resolves a typed response from the peer', async () => {
			const bus = createMemoryBus();
			const peer = createTransport(bus.connect());
			const controller = createContentController({ channel: bus.connect() });

			controller.start();

			peer.onRequest('translation.start', () => ({
				translatedText: 'Hallo',
				sourceLanguage: 'en',
				targetLanguage: 'de',
				route: { languages: ['en', 'de'], modelIds: ['en-de'] },
			}));

			await expect(
				controller.send('translation.start', {
					tabId: 1,
					sourceLanguage: 'en',
					targetLanguage: 'de',
					text: 'Hello',
				}),
			).resolves.toEqual({
				translatedText: 'Hallo',
				sourceLanguage: 'en',
				targetLanguage: 'de',
				route: { languages: ['en', 'de'], modelIds: ['en-de'] },
			});

			peer.destroy();
			controller.destroy();
		});

		it('propagates a ProtocolError from the peer unchanged', async () => {
			const bus = createMemoryBus();
			const peer = createTransport(bus.connect());
			const controller = createContentController({ channel: bus.connect() });

			controller.start();

			peer.onRequest('translation.start', () => {
				throw createProtocolError('UNSUPPORTED_LANGUAGE_PAIR', 'No route for en → de.', {
					retryable: false,
				});
			});

			await expect(
				controller.send('translation.start', {
					tabId: 1,
					sourceLanguage: 'en',
					targetLanguage: 'de',
					text: 'Hello',
				}),
			).rejects.toMatchObject({
				code: 'UNSUPPORTED_LANGUAGE_PAIR',
				message: 'No route for en → de.',
				retryable: false,
			});

			peer.destroy();
			controller.destroy();
		});

		it('maps an unavailable background context to a retryable TRANSPORT_ERROR', async () => {
			const controller = createContentController({
				channel: createUnavailableChannel('context-unavailable'),
			});

			controller.start();

			await expect(controller.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
				retryable: true,
			});

			controller.destroy();
		});

		it('maps an invalidated extension context to a non-retryable TRANSPORT_ERROR', async () => {
			const controller = createContentController({
				channel: createUnavailableChannel('context-invalidated'),
			});

			controller.start();

			await expect(controller.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
				retryable: false,
			});

			controller.destroy();
		});
	});

	// Real Background → Content Script delivery requires tab/frame addressing
	// (the routing layer) and is out of scope here. These tests validate the
	// transport contract over an abstract channel only.
	describe('incoming requests', () => {
		it('answers an incoming request through the handler registered at start', async () => {
			const bus = createMemoryBus();
			const peer = createTransport(bus.connect());
			const controller = createContentController({
				channel: bus.connect(),
				registerHandlers: (registration) => {
					registration.registerHandler('translation.restore', () => ({ restored: true }));
				},
			});

			controller.start();

			await expect(peer.send('translation.restore', { tabId: 1 })).resolves.toEqual({
				restored: true,
			});

			peer.destroy();
			controller.destroy();
		});

		it('stops answering after the handler is unsubscribed', async () => {
			const bus = createMemoryBus();
			const peer = createTransport(bus.connect());
			const controller = createContentController({ channel: bus.connect() });

			controller.start();

			const unsubscribe = controller.registerHandler('translation.restore', () => ({
				restored: true,
			}));
			unsubscribe();

			await expect(peer.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
				code: 'TRANSPORT_ERROR',
			});

			peer.destroy();
			controller.destroy();
		});
	});

	describe('events', () => {
		it('delivers a published event to the registered listener', async () => {
			const bus = createMemoryBus();
			const peer = createTransport(bus.connect());
			const controller = createContentController({ channel: bus.connect() });
			const payload = {
				requestId: 'req-1',
				tabId: 1,
				completed: 1,
				total: 2,
				percentage: 50,
				stage: 'translating',
			} as const;

			controller.start();

			const listener = vi.fn();
			controller.onEvent('translation.progress', listener);

			await peer.publish('translation.progress', payload);

			expect(listener).toHaveBeenCalledTimes(1);
			expect(listener).toHaveBeenCalledWith(payload);

			peer.destroy();
			controller.destroy();
		});
	});

	describe('destroy', () => {
		it('supports destroy before start and repeated destroy calls', () => {
			const controller = createContentController();

			expect(() => {
				controller.destroy();
				controller.destroy();
			}).not.toThrow();
		});

		it('rejects pending requests with REQUEST_CANCELLED on destroy', async () => {
			const hangingChannel: TransportChannel = {
				send: () => new Promise(() => {}),
				onMessage: () => () => {},
			};
			const controller = createContentController({ channel: hangingChannel });

			controller.start();

			const pending = controller.send('translation.restore', { tabId: 1 });

			controller.destroy();

			await expect(pending).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		});

		it('starts a fresh transport after destroy', async () => {
			const bus = createMemoryBus();
			const peer = createTransport(bus.connect());
			const controller = createContentController({ channel: bus.connect() });

			controller.start();
			controller.destroy();
			controller.start();

			controller.registerHandler('translation.restore', () => ({ restored: true }));

			await expect(peer.send('translation.restore', { tabId: 1 })).resolves.toEqual({
				restored: true,
			});

			peer.destroy();
			controller.destroy();
		});

		it('keeps two controller instances independent', async () => {
			const busA = createMemoryBus();
			const busB = createMemoryBus();
			const controllerA = createContentController({ channel: busA.connect() });
			const controllerB = createContentController({ channel: busB.connect() });

			controllerA.start();
			controllerB.start();

			controllerA.registerHandler('translation.restore', () => ({ restored: true }));
			controllerB.registerHandler('translation.restore', () => ({ restored: false }));

			const peerA = createTransport(busA.connect());

			await expect(peerA.send('translation.restore', { tabId: 1 })).resolves.toEqual({
				restored: true,
			});

			peerA.destroy();
			controllerA.destroy();
			controllerB.destroy();
		});
	});
});
