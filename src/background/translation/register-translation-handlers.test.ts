import { describe, expect, it, vi } from 'vitest';

import { createTranslationHandlerRegistration } from './register-translation-handlers';
import type { TranslationService } from './translation-service';
import { createBackgroundController } from '@/background/background-controller';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import { createProtocolError } from '@/shared/messaging';

function createFakeService(): TranslationService {
	return {
		start: vi.fn(async () => ({
			translatedText: 'Hola',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: ['en-es'] },
		})),
		cancel: vi.fn(async () => ({ cancelled: true })),
	};
}

function contentScriptSender() {
	return {
		extensionId: browser.runtime.id,
		origin: 'https://page.example',
		url: 'https://page.example/article',
		tabId: 7,
		frameId: 0,
	};
}

function internalSender() {
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	return {
		extensionId: browser.runtime.id,
		url: `${extensionOrigin}/popup.html`,
	};
}

function createConnectedClient(service: TranslationService) {
	const bus = createMemoryBus();
	const controller = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: createTranslationHandlerRegistration(service),
		senderPolicy: createBackgroundSenderPolicy(),
	});
	controller.start();

	const client = createTransport(bus.connect({ sender: contentScriptSender() }));

	return { client, controller };
}

function createInternalClient(service: TranslationService) {
	const bus = createMemoryBus();
	const controller = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: createTranslationHandlerRegistration(service),
		senderPolicy: createBackgroundSenderPolicy(),
	});
	controller.start();

	const client = createTransport(bus.connect({ sender: internalSender() }));

	return { client, controller };
}

describe('createTranslationHandlerRegistration', () => {
	it('routes translation.start and passes the envelope requestId', async () => {
		const service = createFakeService();
		const { client, controller } = createConnectedClient(service);

		const result = await client.send('translation.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			segmentId: 'seg-1',
			format: 'text',
			generation: 0,
			text: 'Hello',
		});

		expect(result).toEqual({
			translatedText: 'Hola',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: ['en-es'] },
		});
		expect(service.start).toHaveBeenCalledWith(
			{
				sourceLanguage: 'en',
				targetLanguage: 'es',
				segmentId: 'seg-1',
				format: 'text',
				generation: 0,
				text: 'Hello',
			},
			{ requestId: expect.any(String), ownerKey: 'tab:7:frame:0' },
		);

		await controller.destroy();
	});

	it('routes translation.cancel to the service', async () => {
		const service = createFakeService();
		const { client, controller } = createConnectedClient(service);

		await expect(client.send('translation.cancel', { targetRequestId: 'req-1' })).resolves.toEqual({
			cancelled: true,
		});
		expect(service.cancel).toHaveBeenCalledWith(
			{ targetRequestId: 'req-1' },
			{ ownerKey: 'tab:7:frame:0' },
		);

		await controller.destroy();
	});

	it('routes translation.text.start with the envelope requestId as segmentId', async () => {
		const service = createFakeService();
		const { client, controller } = createInternalClient(service);

		const result = await client.send('translation.text.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			text: 'Hello',
		});

		expect(result).toEqual({
			translatedText: 'Hola',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: ['en-es'] },
		});

		const [payload, context] = vi.mocked(service.start).mock.calls[0]!;

		expect(payload).toEqual({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			segmentId: context.requestId,
			format: 'text',
			generation: 0,
			text: 'Hello',
		});
		expect(context.requestId).toEqual(expect.any(String));

		await controller.destroy();
	});

	it('routes translation.text.cancel to the service', async () => {
		const service = createFakeService();
		const { client, controller } = createInternalClient(service);

		await expect(
			client.send('translation.text.cancel', { targetRequestId: 'req-1' }),
		).resolves.toEqual({ cancelled: true });
		expect(service.cancel).toHaveBeenCalledWith({ targetRequestId: 'req-1' }, { ownerKey: null });

		await controller.destroy();
	});

	it('denies translation.text requests from content script senders', async () => {
		const service = createFakeService();
		const { client, controller } = createConnectedClient(service);

		await expect(
			client.send('translation.text.start', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				text: 'Hello',
			}),
		).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
		expect(service.start).not.toHaveBeenCalled();

		await controller.destroy();
	});

	it('propagates typed service errors without wrapping', async () => {
		const service = createFakeService();

		vi.mocked(service.start).mockRejectedValue(
			createProtocolError('UNSUPPORTED_LANGUAGE_PAIR', 'Not supported.', { retryable: false }),
		);

		const { client, controller } = createConnectedClient(service);

		await expect(
			client.send('translation.start', {
				sourceLanguage: 'en',
				targetLanguage: 'zz',
				segmentId: 'seg-1',
				format: 'text',
				generation: 0,
				text: 'Hello',
			}),
		).rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });

		await controller.destroy();
	});

	it('leaves translation.restore to the dedicated forwarder registration', async () => {
		const service = createFakeService();
		const { client, controller } = createConnectedClient(service);

		// This harness registers only translation.start/cancel; the restore
		// forwarder is a separate registration (register-translation-restore-forwarder).
		await expect(client.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
		});
		expect(service.start).not.toHaveBeenCalled();

		await controller.destroy();
	});
});
