import { describe, expect, it } from 'vitest';

import { createMemoryBus } from './testing';

describe('createMemoryBus', () => {
	it('delivers the sending connection sender to other connections', async () => {
		const bus = createMemoryBus();
		const client = bus.connect({
			sender: { extensionId: 'extension-id', origin: 'chrome-extension://extension-id' },
		});
		const server = bus.connect();

		let receivedSender: unknown = 'not-delivered';

		server.onMessage((_message, sender) => {
			receivedSender = sender;

			return false;
		});

		await client.send({ type: 'request' });

		expect(receivedSender).toEqual({
			extensionId: 'extension-id',
			origin: 'chrome-extension://extension-id',
		});
	});

	it('delivers an undefined sender for connections without an identity', async () => {
		const bus = createMemoryBus();
		const client = bus.connect();
		const server = bus.connect();

		let receivedSender: unknown = 'not-delivered';

		server.onMessage((_message, sender) => {
			receivedSender = sender;

			return false;
		});

		await client.send({ type: 'request' });

		expect(receivedSender).toBeUndefined();
	});
});
