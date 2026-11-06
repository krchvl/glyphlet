import type { Transport } from '@/shared/transport';
import { createProtocolError } from '@/shared/messaging';

import { decodeBase64, encodeBase64 } from './zstd-decode-protocol';
import type { ZstdDecoder } from './zstd-decoder';

export type ZstdDecodeRelayOptions = {
	// Creates a decoder with the decoded-output budget carried by the first push.
	createZstdDecoder: (maxOutputBytes: number) => ZstdDecoder;
	idleTimeoutMs?: number;
	now?: () => number;
};

type RelayEntry = {
	decoder: ZstdDecoder;
	lastUsedAt: number;
};

// Offscreen side of the decode relay: hosts one decoder per decoderId, pushes
// compressed pieces through it, and reaps decoders that stopped receiving
// pushes both on demand (every push) and periodically. Decode failures destroy
// the decoder: its stream state is broken and a new id starts fresh.
export function setupZstdDecodeRelay(transport: Transport, options: ZstdDecodeRelayOptions): void {
	const idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
	const now = options.now ?? Date.now;
	const decoders = new Map<string, RelayEntry>();

	function reapIdleDecoders(currentTime: number): void {
		for (const [decoderId, entry] of decoders) {
			if (currentTime - entry.lastUsedAt > idleTimeoutMs) {
				entry.decoder.destroy();
				decoders.delete(decoderId);
			}
		}
	}

	const reapTimer = setInterval(() => {
		reapIdleDecoders(now());
	}, idleTimeoutMs);

	// The relay lives as long as the Offscreen Document; the timer needs no
	// teardown beyond the document's own destruction.
	void reapTimer;

	transport.onRequest('zstd.push', async (payload) => {
		const currentTime = now();

		reapIdleDecoders(currentTime);

		let entry = decoders.get(payload.decoderId);

		if (!entry) {
			entry = {
				decoder: options.createZstdDecoder(payload.maxDecodedBytes),
				lastUsedAt: currentTime,
			};
			decoders.set(payload.decoderId, entry);
		}

		entry.lastUsedAt = currentTime;

		const bytes = decodeBase64(payload.chunk);
		let decoded: Uint8Array<ArrayBuffer>[];

		try {
			decoded = await entry.decoder.push(bytes, payload.last);
		} catch (error) {
			entry.decoder.destroy();
			decoders.delete(payload.decoderId);

			const message = error instanceof Error ? error.message : String(error);

			throw createProtocolError('MODEL_VERIFICATION_FAILED', message, { retryable: false });
		}

		if (payload.last) {
			entry.decoder.destroy();
			decoders.delete(payload.decoderId);
		}

		return { chunks: decoded.map(encodeBase64) };
	});

	transport.onRequest('zstd.close', (payload) => {
		const entry = decoders.get(payload.decoderId);

		if (entry) {
			entry.decoder.destroy();
			decoders.delete(payload.decoderId);
		}

		return { closed: entry !== undefined };
	});
}
