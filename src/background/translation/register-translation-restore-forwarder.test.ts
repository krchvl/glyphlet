import { describe, expect, it, vi } from 'vitest';
import type { RequestType, ResponseData } from '@/shared/messaging';
import { createResponseMessage, createSuccessResult } from '@/shared/messaging';
import type { TabsMessageSender } from '@/shared/transport';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import { createBackgroundController } from '@/background/background-controller';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';

import { createTranslationRestoreForwarder } from './register-translation-restore-forwarder';

function createRespondingSender<T extends RequestType>(data: ResponseData<T>): TabsMessageSender {
	return vi.fn(async (_tabId: number, message: unknown) => {
		const request = message as { requestId: string };

		return createResponseMessage<T>(request.requestId, createSuccessResult(data));
	});
}

function createHarness(sendMessage: TabsMessageSender) {
	const bus = createMemoryBus();
	const controller = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: createTranslationRestoreForwarder({ sendMessage }),
		senderPolicy: createBackgroundSenderPolicy(),
	});
	controller.start();

	const client = createTransport(bus.connect({ sender: internalSender() }));

	return { client, controller };
}

function internalSender() {
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	return {
		extensionId: browser.runtime.id,
		url: `${extensionOrigin}/background.js`,
	};
}

describe('createTranslationRestoreForwarder', () => {
	it('forwards translation.restore to the addressed tab and relays the content verdict', async () => {
		const sendMessage = createRespondingSender({ restored: true });
		const { client, controller } = createHarness(sendMessage);

		await expect(client.send('translation.restore', { tabId: 42 })).resolves.toEqual({
			restored: true,
		});
		expect(sendMessage).toHaveBeenCalledWith(42, expect.anything(), { frameId: 0 });

		await controller.destroy();
	});

	it('addresses an explicit frame and relays a partial restore verdict', async () => {
		const sendMessage = createRespondingSender({ restored: false });
		const { client, controller } = createHarness(sendMessage);

		await expect(client.send('translation.restore', { tabId: 42, frameId: 3 })).resolves.toEqual({
			restored: false,
		});
		expect(sendMessage).toHaveBeenCalledWith(42, expect.anything(), { frameId: 3 });

		await controller.destroy();
	});

	it('propagates a delivery failure instead of masking it as restored', async () => {
		const sendMessage = vi.fn(async () => {
			throw new Error('Could not establish connection. Receiving end does not exist.');
		});
		const { client, controller } = createHarness(sendMessage);

		await expect(client.send('translation.restore', { tabId: 42 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
		});

		await controller.destroy();
	});

	it('stays silent for a sender that is not an internal extension context', async () => {
		const bus = createMemoryBus();
		const controller = createBackgroundController({
			channel: bus.connect(),
			registerHandlers: createTranslationRestoreForwarder({
				sendMessage: createRespondingSender({ restored: true }),
			}),
			senderPolicy: createBackgroundSenderPolicy(),
		});
		controller.start();

		const contentClient = createTransport(
			bus.connect({
				sender: {
					extensionId: browser.runtime.id,
					origin: 'https://page.example',
					tabId: 7,
				},
			}),
		);

		await expect(contentClient.send('translation.restore', { tabId: 7 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
		});

		contentClient.destroy();
		await controller.destroy();
	});
});
