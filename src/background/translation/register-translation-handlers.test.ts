import { describe, expect, it, vi } from 'vitest';

import { createTranslationHandlerRegistration } from './register-translation-handlers';
import type { TranslationService } from './translation-service';
import { createBackgroundController } from '@/background/background-controller';
import { allowAnySender } from '@/background/sender-policy';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import type { SenderPolicyMap } from '@/shared/transport';
import { createProtocolError } from '@/shared/messaging';

// The translation registration is not wired behind the background router yet,
// so its policy entries do not exist; the tests use a permissive stand-in.
const TEST_SENDER_POLICY = {
	'translation.start': allowAnySender,
	'translation.cancel': allowAnySender,
} satisfies SenderPolicyMap;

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

function createConnectedClient(service: TranslationService) {
	const bus = createMemoryBus();
	const controller = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: createTranslationHandlerRegistration(service),
		senderPolicy: TEST_SENDER_POLICY,
	});
	controller.start();

	const client = createTransport(bus.connect());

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
			{ requestId: expect.any(String) },
		);

		await controller.destroy();
	});

	it('routes translation.cancel to the service', async () => {
		const service = createFakeService();
		const { client, controller } = createConnectedClient(service);

		await expect(client.send('translation.cancel', { targetRequestId: 'req-1' })).resolves.toEqual({
			cancelled: true,
		});
		expect(service.cancel).toHaveBeenCalledWith({ targetRequestId: 'req-1' });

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

	it('leaves translation.restore unregistered', async () => {
		const service = createFakeService();
		const { client, controller } = createConnectedClient(service);

		// A valid request type with no registered handler fails delivery instead of
		// producing a response.
		await expect(client.send('translation.restore', { tabId: 1 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
		});
		expect(service.start).not.toHaveBeenCalled();

		await controller.destroy();
	});
});
