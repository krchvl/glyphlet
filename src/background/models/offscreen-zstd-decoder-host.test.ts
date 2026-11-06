import { describe, expect, it } from 'vitest';

import { createOffscreenZstdDecoderFactory } from './offscreen-zstd-decoder-host';
import { setupZstdDecodeRelay } from './zstd-decode-relay';
import {
	createInlineZstdDecoder,
	DECODE_FIXTURE_DECODED_BYTES,
	DECODE_FIXTURE_SHA256,
	readDecodeFixture,
} from './testing';
import { createMemoryChannelPair } from '@/shared/transport/channels/memory';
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

describe('createOffscreenZstdDecoderFactory', () => {
	it('creates the offscreen document on first push and decodes through the relay', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: () => createInlineZstdDecoder(),
		});

		const offscreenApi = createFakeOffscreenApi();
		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			offscreenApi,
			discovery: {
				getContexts: async () => (offscreenApi.state.exists ? [{ documentUrl: CONTEXT_URL }] : []),
			},
		});

		const decoder = factory();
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

		// The document exists now: a second decoder must not create it again. A
		// non-final push may legitimately produce no decoded blocks yet; the point
		// is that the push resolves against the existing document.
		const second = factory();
		await second.push(fixture.subarray(0, CHUNK), false);

		expect(offscreenApi.calls).toEqual([`create:${CONTEXT_URL}`]);
	});

	it('does not create the document when discovery already finds it', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: () => createInlineZstdDecoder(),
		});

		const offscreenApi = createFakeOffscreenApi();
		const factory = createOffscreenZstdDecoderFactory({
			channel: clientChannel,
			offscreenApi,
			discovery: {
				getContexts: async () => [{ documentUrl: CONTEXT_URL }],
			},
		});

		const decoder = factory();
		await decoder.push(readDecodeFixture().subarray(0, CHUNK), false);

		expect(offscreenApi.calls).toHaveLength(0);
	});

	it('fails with a retryable transport error when creation does not succeed', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: () => createInlineZstdDecoder(),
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
			recoveryPolicy: { maxAttempts: 1, initialDelayMs: 1, maxDelayMs: 1 },
		});

		const decoder = factory();

		await expect(decoder.push(readDecodeFixture().subarray(0, CHUNK), false)).rejects.toMatchObject(
			{
				code: 'TRANSPORT_ERROR',
				retryable: true,
			},
		);
	});
});

// The fake runtime resolves the extension URL; derive the context URL the same
// way the host does so discovery and creation agree on one address.
const CONTEXT_URL = browser.runtime.getURL('/offscreen.html');
