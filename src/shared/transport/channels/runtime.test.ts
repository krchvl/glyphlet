import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTransport } from '../transport';
import { createRuntimeChannel } from './runtime';
import type { EngineStatusResult } from '@/shared/messaging';

describe('createRuntimeChannel', () => {
	it('completes a request-response roundtrip with an async handler', async () => {
		const client = createTransport(createRuntimeChannel());
		const server = createTransport(createRuntimeChannel());

		server.onRequest('engine.status', async () => {
			await Promise.resolve();

			return { status: 'ready', loadedModelIds: ['deen'] };
		});

		const result = await client.send('engine.status', {});

		expect(result).toEqual({ status: 'ready', loadedModelIds: ['deen'] });

		client.destroy();
		server.destroy();
	});

	it('delivers published events to a subscriber', async () => {
		const client = createTransport(createRuntimeChannel());
		const server = createTransport(createRuntimeChannel());

		const received: Array<{ status: string; loadedModelIds: string[] }> = [];
		client.onEvent('engine.status.changed', (payload) => {
			received.push(payload);
		});

		await server.publish('engine.status.changed', { status: 'ready', loadedModelIds: ['deen'] });

		expect(received).toEqual([{ status: 'ready', loadedModelIds: ['deen'] }]);

		client.destroy();
		server.destroy();
	});

	it('maps a failed delivery to TRANSPORT_ERROR', async () => {
		const client = createTransport(createRuntimeChannel());

		await expect(client.send('engine.status', {})).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
		});

		client.destroy();
	});

	it('stops listening after the transport is destroyed', async () => {
		const handler = vi.fn((): EngineStatusResult => ({ status: 'ready', loadedModelIds: [] }));
		const server = createTransport(createRuntimeChannel());

		server.onRequest('engine.status', handler);
		server.destroy();

		const client = createTransport(createRuntimeChannel());

		await expect(client.send('engine.status', {})).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
		});
		expect(handler).not.toHaveBeenCalled();

		client.destroy();
	});
});

describe('createRuntimeChannel adapter selection', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('selects the adapter matching the chrome build target', async () => {
		vi.stubEnv('BROWSER', 'chrome');
		const sendMessage = vi
			.spyOn(browser.runtime, 'sendMessage')
			.mockRejectedValue(new Error('delivery failed'));
		const channel = createRuntimeChannel();

		await expect(channel.send({})).rejects.toMatchObject({ browser: 'chrome' });

		sendMessage.mockRestore();
	});

	it('selects the adapter matching the firefox build target', async () => {
		vi.stubEnv('BROWSER', 'firefox');
		const sendMessage = vi
			.spyOn(browser.runtime, 'sendMessage')
			.mockRejectedValue(new Error('delivery failed'));
		const channel = createRuntimeChannel();

		await expect(channel.send({})).rejects.toMatchObject({ browser: 'firefox' });

		sendMessage.mockRestore();
	});

	it('rejects an unsupported build target', () => {
		vi.stubEnv('BROWSER', 'safari');

		expect(() => createRuntimeChannel()).toThrow('Unsupported browser build target: safari');
	});
});
