import { describe, expect, it, vi } from 'vitest';

import { createOffscreenZstdDecoderFactory } from './offscreen-zstd-decoder-host';
import { setupZstdDecodeRelay } from './zstd-decode-relay';
import {
	createInlineZstdDecoder,
	DECODE_FIXTURE_DECODED_BYTES,
	DECODE_FIXTURE_SHA256,
	readDecodeFixture,
} from './testing';
import { createMemoryChannelPair } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import { sha256Hex } from '@/models/sha256';

const CHUNK = 32 * 1024;

function createFakeOffscreenApi() {
	const calls: string[] = [];
	const state = { exists: false };

	return {
		calls,
		state,
		createDocument: async (params: { url: string }) => {
			calls.push(`create:${params.url}`);
			state.exists = true;
		},
		closeDocument: async () => {
			calls.push('close');
			state.exists = false;
		},
	};
}

const CONTEXT_URL = browser.runtime.getURL('/offscreen.html');

describe('createOffscreenZstdDecoderFactory', () => {
	it('releases the document lease when destroy races the first retain', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const retainGate: { resolve: (() => void) | null } = { resolve: null };
		const session = {
			retain: vi.fn(
				() =>
					new Promise<void>((resolve) => {
						retainGate.resolve = resolve;
					}),
			),
			release: vi.fn(async () => {}),
			isAlive: vi.fn(async () => true),
		};
		const factory = createOffscreenZstdDecoderFactory({ channel: clientChannel, session });
		const decoder = factory(DECODE_FIXTURE_DECODED_BYTES);

		const push = decoder.push(readDecodeFixture().subarray(0, CHUNK), true).catch(() => undefined);

		decoder.destroy();
		retainGate.resolve?.();
		await push;

		await vi.waitFor(() => expect(session.release).toHaveBeenCalledTimes(1));
	});

	it('creates the offscreen document on first push and decodes through the relay', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const offscreenApi = createFakeOffscreenApi();
		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			offscreenApi,
			discovery: {
				getContexts: async () => (offscreenApi.state.exists ? [{ documentUrl: CONTEXT_URL }] : []),
			},
		});

		const decoder = factory(DECODE_FIXTURE_DECODED_BYTES);
		const fixture = readDecodeFixture();
		const decoded: Uint8Array[] = [];

		for (let offset = 0; offset < fixture.length; offset += CHUNK) {
			const end = Math.min(offset + CHUNK, fixture.length);
			const decodedChunks = await decoder.push(
				fixture.subarray(offset, end),
				end >= fixture.length,
			);

			decoded.push(...decodedChunks);
		}

		const total = decoded.reduce((sum, chunk) => sum + chunk.length, 0);
		const assembled = new Uint8Array(total);
		let assembledOffset = 0;

		for (const chunk of decoded) {
			assembled.set(chunk, assembledOffset);
			assembledOffset += chunk.length;
		}

		expect(total).toBe(DECODE_FIXTURE_DECODED_BYTES);
		expect(sha256Hex(assembled)).toBe(DECODE_FIXTURE_SHA256);
		expect(offscreenApi.calls).toEqual([`create:${CONTEXT_URL}`]);
	});

	it('does not create the document when discovery already finds it', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const offscreenApi = createFakeOffscreenApi();
		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			offscreenApi,
			discovery: {
				getContexts: async () => [{ documentUrl: CONTEXT_URL }],
			},
		});

		const decoder = factory(1024);
		await decoder.push(readDecodeFixture().subarray(0, CHUNK), false);

		expect(offscreenApi.calls).toHaveLength(0);
	});

	it('fails with a retryable transport error when creation does not succeed', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			offscreenApi: {
				createDocument: async () => {
					throw new Error('offscreen unavailable');
				},
				closeDocument: async () => {},
			},
			discovery: {
				getContexts: async () => [],
			},
		});

		const decoder = factory(1024);

		await expect(decoder.push(readDecodeFixture().subarray(0, CHUNK), false)).rejects.toMatchObject(
			{
				code: 'TRANSPORT_ERROR',
				retryable: true,
			},
		);
	});

	it('kills the session on push failure and fails subsequent pushes immediately', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		let failPushes = true;
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => {
				const decoder = createInlineZstdDecoder({ maxOutputBytes });
				const push = decoder.push.bind(decoder);

				decoder.push = (chunk, last, signal) =>
					failPushes ? Promise.reject(new Error('worker exploded')) : push(chunk, last, signal);

				return decoder;
			},
		});

		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			discovery: { getContexts: async () => [{ documentUrl: CONTEXT_URL }] },
		});
		const decoder = factory(1024);
		const fixture = readDecodeFixture();

		// The relay surfaces the worker failure as MODEL_VERIFICATION_FAILED; the
		// download pipeline maps it to a restartable session failure.
		await expect(decoder.push(fixture.subarray(0, CHUNK), false)).rejects.toMatchObject({
			code: 'MODEL_VERIFICATION_FAILED',
		});

		failPushes = false;

		// The session died with the failed push: a later push on the same decoder
		// must not silently start a new remote stream.
		await expect(decoder.push(fixture.subarray(0, CHUNK), false)).rejects.toThrow('already failed');
	});

	it('closes the offscreen document when the last decoder is destroyed', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const offscreenApi = createFakeOffscreenApi();
		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			offscreenApi,
			discovery: {
				getContexts: async () => (offscreenApi.state.exists ? [{ documentUrl: CONTEXT_URL }] : []),
			},
		});

		const decoder = factory(1024);
		await decoder.push(readDecodeFixture().subarray(0, CHUNK), false);
		decoder.destroy();
		await vi.waitFor(() => {
			expect(offscreenApi.calls).toContain('close');
		});
	});

	it('keeps the document open while another decoder is still active', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const offscreenApi = createFakeOffscreenApi();
		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			offscreenApi,
			discovery: {
				getContexts: async () => (offscreenApi.state.exists ? [{ documentUrl: CONTEXT_URL }] : []),
			},
		});

		const first = factory(1024);
		await first.push(readDecodeFixture().subarray(0, CHUNK), false);

		const second = factory(1024);
		await second.push(readDecodeFixture().subarray(0, CHUNK), false);

		first.destroy();
		await vi.waitFor(() => {
			expect(offscreenApi.calls.filter((call) => call === 'close')).toHaveLength(0);
		});

		second.destroy();
		await vi.waitFor(() => {
			expect(offscreenApi.calls).toContain('close');
		});
	});
});
