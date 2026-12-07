import { describe, expect, it, vi } from 'vitest';

import { createModelHandlerRegistration } from './register-model-handlers';
import type { ModelManager } from './model-manager';
import { createBackgroundController } from '@/background/background-controller';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import type { RequestSender } from '@/shared/transport';
import { createProtocolError } from '@/shared/messaging';

function internalTestSender(): RequestSender {
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	return {
		extensionId: browser.runtime.id,
		url: `${extensionOrigin}/background.js`,
	};
}

function createFakeManager(): ModelManager {
	return {
		download: vi.fn(async () => ({ operationId: 'op-1', status: 'accepted' as const })),
		cancelDownload: vi.fn(async () => ({ cancelled: true })),
		deleteModel: vi.fn(async () => ({ modelId: 'en-es', deleted: true })),
		checkModel: vi.fn(async () => ({
			modelId: 'en-es',
			available: true,
			status: 'installed' as const,
		})),
		invalidateCheck: vi.fn(),
		getOperationStatus: vi.fn(async () => ({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'downloading' as const,
			downloadedBytes: 1024,
			totalBytes: 4096,
		})),
		destroy: vi.fn(async () => {}),
	};
}

function createConnectedClient(manager: ModelManager) {
	const bus = createMemoryBus();
	const controller = createBackgroundController({
		channel: bus.connect(),
		registerHandlers: createModelHandlerRegistration(manager),
		senderPolicy: createBackgroundSenderPolicy(),
	});
	controller.start();

	const client = createTransport(bus.connect({ sender: internalTestSender() }));

	return { controller, client };
}

describe('createModelHandlerRegistration', () => {
	it('routes model requests to the manager', async () => {
		const manager = createFakeManager();
		const { client, controller } = createConnectedClient(manager);

		await expect(client.send('model.check', { modelId: 'en-es' })).resolves.toEqual({
			modelId: 'en-es',
			available: true,
			status: 'installed',
		});
		await expect(client.send('model.download', { modelId: 'en-es' })).resolves.toEqual({
			operationId: 'op-1',
			status: 'accepted',
		});
		await expect(client.send('model.cancelDownload', { operationId: 'op-1' })).resolves.toEqual({
			cancelled: true,
		});
		await expect(client.send('model.delete', { modelId: 'en-es' })).resolves.toEqual({
			modelId: 'en-es',
			deleted: true,
		});
		await expect(client.send('model.operation.status', { operationId: 'op-1' })).resolves.toEqual({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'downloading',
			downloadedBytes: 1024,
			totalBytes: 4096,
		});

		expect(manager.checkModel).toHaveBeenCalledWith('en-es');
		expect(manager.download).toHaveBeenCalledWith('en-es', undefined);
		expect(manager.cancelDownload).toHaveBeenCalledWith('op-1');
		expect(manager.deleteModel).toHaveBeenCalledWith('en-es');
		expect(manager.getOperationStatus).toHaveBeenCalledWith('op-1');

		client.destroy();
		await controller.destroy();
	});

	it('forwards the download consumer to the manager', async () => {
		const manager = createFakeManager();
		const { client, controller } = createConnectedClient(manager);

		await client.send('model.download', { modelId: 'en-es', consumerId: 'page:7' });

		expect(manager.download).toHaveBeenCalledWith('en-es', 'page:7');

		client.destroy();
		await controller.destroy();
	});

	it('propagates manager failures with their original error codes', async () => {
		const manager = createFakeManager();

		manager.download = vi.fn(() =>
			Promise.reject(
				createProtocolError('MODEL_DOWNLOAD_FAILED', 'Model "en-es" is already installed.', {
					details: { reason: 'already-installed' },
					retryable: false,
				}),
			),
		);

		const { client, controller } = createConnectedClient(manager);

		await expect(client.send('model.download', { modelId: 'en-es' })).rejects.toMatchObject({
			code: 'MODEL_DOWNLOAD_FAILED',
		});

		client.destroy();
		await controller.destroy();
	});
});
