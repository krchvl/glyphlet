import { describe, expect, it } from 'vitest';

import { setupZstdDecodeRelay } from './zstd-decode-relay';
import {
	createInlineZstdDecoder,
	DECODE_FIXTURE_DECODED_BYTES,
	DECODE_FIXTURE_SHA256,
	readDecodeFixture,
} from './testing';
import { decodeBase64, encodeBase64 } from './zstd-decode-protocol';
import { createMemoryChannelPair } from '@/shared/transport/channels/memory';
import { createTransport } from '@/shared/transport';
import { sha256Hex } from '@/models/sha256';

const CHUNK = 32 * 1024;

async function pushFixture(
	client: ReturnType<typeof createTransport>,
	decoderId: string,
	options: { tamper?: boolean } = {},
): Promise<Uint8Array[]> {
	const fixture = readDecodeFixture();
	const decoded: Uint8Array[] = [];

	for (let offset = 0; offset < fixture.length; offset += CHUNK) {
		const end = Math.min(offset + CHUNK, fixture.length);
		const isLast = end >= fixture.length;
		let chunk = fixture.subarray(offset, end);

		if (options.tamper && isLast) {
			chunk = chunk.slice();
			chunk[chunk.length - 1] = (chunk[chunk.length - 1]! + 1) & 0xff;
		}

		const data = await client.send('zstd.push', {
			decoderId,
			chunk: encodeBase64(chunk),
			last: isLast,
			maxDecodedBytes: DECODE_FIXTURE_DECODED_BYTES,
		});

		for (const text of data.chunks) {
			decoded.push(decodeBase64(text));
		}
	}

	return decoded;
}

describe('setupZstdDecodeRelay', () => {
	it('decodes pushed pieces through the relay and auto-closes on the final push', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		const created: string[] = [];
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => {
				const decoder = createInlineZstdDecoder({ maxOutputBytes });
				created.push('decoder');
				return decoder;
			},
		});

		const client = createTransport(clientChannel);
		const decoded = await pushFixture(client, 'decoder-1');

		const total = decoded.reduce((sum, chunk) => sum + chunk.length, 0);
		const assembled = new Uint8Array(total);
		let offset = 0;

		for (const chunk of decoded) {
			assembled.set(chunk, offset);
			offset += chunk.length;
		}

		expect(total).toBe(DECODE_FIXTURE_DECODED_BYTES);
		expect(sha256Hex(assembled)).toBe(DECODE_FIXTURE_SHA256);
		expect(created).toHaveLength(1);

		client.destroy();
	});

	it('starts a fresh decoder for a reused id after the stream ended', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const client = createTransport(clientChannel);
		await pushFixture(client, 'decoder-1');

		// The first push of a fresh stream is valid on its own; a second full decode
		// over the same id proves the old decoder is gone and a new one was created.
		const decoded = await pushFixture(client, 'decoder-1');

		expect(decoded.length).toBeGreaterThan(0);

		client.destroy();
	});

	it('fails a decode error as MODEL_VERIFICATION_FAILED and drops the decoder', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const client = createTransport(clientChannel);

		await expect(
			client.send('zstd.push', {
				decoderId: 'decoder-1',
				maxDecodedBytes: DECODE_FIXTURE_DECODED_BYTES,
				chunk: encodeBase64(
					(() => {
						const corrupted = new Uint8Array(readDecodeFixture());
						corrupted[1] = (corrupted[1]! + 1) & 0xff;

						return corrupted.subarray(0, 16 * 1024);
					})(),
				),
				last: false,
			}),
		).rejects.toMatchObject({ code: 'MODEL_VERIFICATION_FAILED' });

		client.destroy();
	});

	it('reports closed: false when closing an unknown decoder', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => createInlineZstdDecoder({ maxOutputBytes }),
		});

		const client = createTransport(clientChannel);
		const data = await client.send('zstd.close', { decoderId: 'unknown' });

		expect(data.closed).toBe(false);

		client.destroy();
	});

	it('reaps decoders that stopped receiving pushes', async () => {
		const [serverChannel, clientChannel] = createMemoryChannelPair();
		const destroyed: string[] = [];
		let currentTime = 1_000;
		setupZstdDecodeRelay(createTransport(serverChannel), {
			createZstdDecoder: (maxOutputBytes) => {
				const decoder = createInlineZstdDecoder({ maxOutputBytes });
				const wrappedDestroy = decoder.destroy as () => void;
				decoder.destroy = () => {
					destroyed.push('decoder');
					wrappedDestroy();
				};

				return decoder;
			},
			idleTimeoutMs: 5_000,
			now: () => currentTime,
		});

		const client = createTransport(clientChannel);

		await client.send('zstd.push', {
			decoderId: 'idle-decoder',
			chunk: encodeBase64(new Uint8Array(4)),
			last: false,
			maxDecodedBytes: 1024,
		});
		currentTime += 10_000;
		await client.send('zstd.push', {
			decoderId: 'other-decoder',
			chunk: encodeBase64(new Uint8Array(4)),
			last: false,
			maxDecodedBytes: 1024,
		});

		expect(destroyed).toHaveLength(1);

		const closed = await client.send('zstd.close', { decoderId: 'idle-decoder' });

		expect(closed.closed).toBe(false);

		client.destroy();
	});
});
