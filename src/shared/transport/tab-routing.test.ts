import { describe, expect, it, vi } from 'vitest';
import type { RequestType, ResponseData } from '@/shared/messaging';
import { createResponseMessage, createSuccessResult } from '@/shared/messaging';
import { createTabChannel, createTabTransport } from './tab-routing';
import type { MessageTarget, TabsMessageSender } from './tab-routing';

function createRespondingSender<T extends RequestType>(data: ResponseData<T>): TabsMessageSender {
	return vi.fn(async (_tabId: number, message: unknown) => {
		const request = message as { requestId: string };

		return createResponseMessage<T>(request.requestId, createSuccessResult(data));
	});
}

function createHangingSender(): TabsMessageSender {
	return () => new Promise(() => {});
}

describe('createTabChannel', () => {
	it('sends to the requested tab and frame', async () => {
		const sendMessage = vi.fn(async () => undefined);
		const channel = createTabChannel({ tabId: 42, frameId: 3 }, { sendMessage });

		await channel.send({ type: 'test' });

		expect(sendMessage).toHaveBeenCalledWith(42, { type: 'test' }, { frameId: 3 });
	});

	it('defaults the frame to the top frame', async () => {
		const sendMessage = vi.fn(async () => undefined);
		const channel = createTabChannel({ tabId: 42 }, { sendMessage });

		await channel.send({ type: 'test' });

		expect(sendMessage).toHaveBeenCalledWith(42, { type: 'test' }, { frameId: 0 });
	});

	it('wraps a missing-tab rejection into a typed delivery error', async () => {
		vi.stubEnv('BROWSER', 'chrome');
		const sendMessage = vi.fn(async () => {
			throw new Error('No tab with id: 42.');
		});
		const channel = createTabChannel({ tabId: 42 }, { sendMessage });

		await expect(channel.send({ type: 'test' })).rejects.toMatchObject({
			name: 'TransportDeliveryError',
			browser: 'chrome',
			kind: 'unknown',
		});
	});

	it('wraps a port-closed rejection into a typed delivery error', async () => {
		vi.stubEnv('BROWSER', 'chrome');
		const sendMessage = vi.fn(async () => {
			throw new Error('The message port closed before a response was received.');
		});
		const channel = createTabChannel({ tabId: 42 }, { sendMessage });

		await expect(channel.send({ type: 'test' })).rejects.toMatchObject({
			name: 'TransportDeliveryError',
			browser: 'chrome',
			kind: 'response-channel-closed',
		});
	});

	it.each([{ frameId: 0 }, { tabId: -1 }, { tabId: 1.5 }, { tabId: 1, frameId: -1 }])(
		'rejects an invalid target %j',
		(target) => {
			expect(() => createTabChannel(target as MessageTarget)).toThrow();
		},
	);

	it('returns a no-op unsubscribe from onMessage', () => {
		const channel = createTabChannel({ tabId: 1 });

		expect(() => channel.onMessage(() => {})()).not.toThrow();
	});
});

describe('createTabTransport', () => {
	it('retains document addressing through transport and channel validation', async () => {
		const sendMessage = createRespondingSender({ restored: true });
		const transport = createTabTransport(
			{ tabId: 42, frameId: 3, documentId: 'current-document' },
			{ sendMessage },
		);
		await transport.send('translation.restore', { tabId: 42, frameId: 3 });
		expect(sendMessage).toHaveBeenCalledWith(
			42,
			expect.objectContaining({ type: 'translation.restore' }),
			{ frameId: 3, documentId: 'current-document' },
		);
		transport.destroy();
	});

	it.each(['', '   ', 42])('rejects an invalid document target %j', (documentId) => {
		expect(() => createTabTransport({ tabId: 42, documentId } as MessageTarget)).toThrow(
			'documentId must be a non-empty string',
		);
	});

	it('completes a typed request-response roundtrip', async () => {
		const sendMessage = createRespondingSender({ restored: true });
		const transport = createTabTransport({ tabId: 42 }, { sendMessage });

		const result = await transport.send('translation.restore', { tabId: 42 });

		expect(result).toEqual({ restored: true });
		expect(sendMessage).toHaveBeenCalledWith(
			42,
			expect.objectContaining({ type: 'translation.restore' }),
			{ frameId: 0 },
		);

		transport.destroy();
	});

	it('rejects a payload whose tabId disagrees with the target', () => {
		const transport = createTabTransport({ tabId: 42 });

		expect(() => transport.send('translation.restore', { tabId: 43 })).toThrow(
			'does not match the channel target',
		);
	});

	it('rejects a payload whose frameId disagrees with the target', () => {
		const transport = createTabTransport({ tabId: 42, frameId: 3 });

		expect(() => transport.send('translation.restore', { tabId: 42, frameId: 5 })).toThrow(
			'does not match the channel target',
		);
		expect(() => transport.send('translation.restore', { tabId: 42 })).toThrow(
			'does not match the channel target',
		);
	});

	it('accepts payload addressing that matches the target', async () => {
		const sendMessage = createRespondingSender({ restored: true });
		const transport = createTabTransport({ tabId: 42, frameId: 3 }, { sendMessage });

		await expect(transport.send('translation.restore', { tabId: 42, frameId: 3 })).resolves.toEqual(
			{ restored: true },
		);

		transport.destroy();
	});

	it('passes through payloads without tab addressing', async () => {
		const sendMessage = createRespondingSender({ cancelled: true });
		const transport = createTabTransport({ tabId: 42 }, { sendMessage });

		await expect(
			transport.send('translation.cancel', { targetRequestId: 'req-1' }),
		).resolves.toEqual({ cancelled: true });

		transport.destroy();
	});

	it('maps a missing tab to a non-retryable TRANSPORT_ERROR', async () => {
		vi.stubEnv('BROWSER', 'chrome');
		const sendMessage = vi.fn(async () => {
			throw new Error('No tab with id: 42.');
		});
		const transport = createTabTransport({ tabId: 42 }, { sendMessage });

		await expect(transport.send('translation.restore', { tabId: 42 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
			retryable: false,
			details: { failureKind: 'unknown' },
		});
	});

	it('maps a missing receiver on an existing tab to a retryable TRANSPORT_ERROR', async () => {
		vi.stubEnv('BROWSER', 'chrome');
		const sendMessage = vi.fn(async () => {
			throw new Error('Could not establish connection. Receiving end does not exist.');
		});
		const transport = createTabTransport({ tabId: 42 }, { sendMessage });

		await expect(transport.send('translation.restore', { tabId: 42 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
			retryable: true,
			details: { failureKind: 'context-unavailable' },
		});
	});

	it('applies the default timeout of the request type', async () => {
		vi.useFakeTimers();
		const transport = createTabTransport({ tabId: 42 }, { sendMessage: createHangingSender() });

		const sendPromise = transport.send('translation.restore', { tabId: 42 });

		vi.advanceTimersByTime(30_000);

		await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });

		transport.destroy();
		vi.useRealTimers();
	});

	it('rejects a send cancelled through the abort signal', async () => {
		const controller = new AbortController();
		const transport = createTabTransport({ tabId: 42 }, { sendMessage: createHangingSender() });

		const sendPromise = transport.send(
			'translation.restore',
			{ tabId: 42 },
			{
				timeoutMs: null,
				signal: controller.signal,
			},
		);

		controller.abort();

		await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });

		transport.destroy();
	});

	it('rejects pending sends on destroy and refuses new sends', async () => {
		const transport = createTabTransport({ tabId: 42 }, { sendMessage: createHangingSender() });

		const sendPromise = transport.send('translation.restore', { tabId: 42 }, { timeoutMs: null });

		transport.destroy();

		await expect(sendPromise).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		await expect(transport.send('translation.restore', { tabId: 42 })).rejects.toMatchObject({
			code: 'TRANSPORT_ERROR',
		});
	});

	it('publishes events best-effort and swallows delivery failures', async () => {
		vi.stubEnv('BROWSER', 'chrome');
		const sendMessage = vi.fn(async () => {
			throw new Error('No tab with id: 42.');
		});
		const transport = createTabTransport({ tabId: 42 }, { sendMessage });

		await expect(
			transport.publish('translation.progress', {
				requestId: 'req-1',
				tabId: 42,
				completed: 1,
				total: 2,
				percentage: 50,
				stage: 'translating',
			}),
		).resolves.toBeUndefined();
	});

	it('rejects event payloads whose addressing disagrees with the target', () => {
		const transport = createTabTransport({ tabId: 42 });

		expect(() =>
			transport.publish('translation.progress', {
				requestId: 'req-1',
				tabId: 43,
				completed: 0,
				total: 2,
				percentage: 0,
				stage: 'queued',
			}),
		).toThrow('does not match the channel target');
	});
});
