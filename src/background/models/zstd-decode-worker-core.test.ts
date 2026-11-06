import { describe, expect, it } from 'vitest';

import { createZstdPushHandler } from './zstd-decode-worker-core';
import { DECODE_FIXTURE_DECODED_BYTES, DECODE_FIXTURE_SHA256, readDecodeFixture } from './testing';
import { sha256Hex } from '@/models/sha256';

type PushResult = { decoded: Uint8Array[]; error: string | null };

function decodeInChunks(compressed: Uint8Array, chunkSize: number): PushResult[] {
	const results: PushResult[] = [];
	const sinkDecoded = (chunks: Uint8Array[]) => {
		results.push({ decoded: chunks, error: null });
	};
	const sinkError = (message: string) => {
		results.push({ decoded: [], error: message });
	};

	const handlePush = createZstdPushHandler({ onDecoded: sinkDecoded, onError: sinkError });

	for (let offset = 0; offset < compressed.length; offset += chunkSize) {
		const end = Math.min(offset + chunkSize, compressed.length);
		const isLast = end >= compressed.length;

		handlePush(compressed.subarray(offset, end), isLast);
	}

	return results;
}

function concatenatedBytes(results: PushResult[]): Uint8Array {
	const total = results.reduce((sum, result) => {
		return sum + result.decoded.reduce((bytes, chunk) => bytes + chunk.length, 0);
	}, 0);

	const assembled = new Uint8Array(total);
	let offset = 0;

	for (const result of results) {
		for (const chunk of result.decoded) {
			assembled.set(chunk, offset);
			offset += chunk.length;
		}
	}

	return assembled;
}

describe('createZstdPushHandler', () => {
	it('decodes the fixture across many pushes and matches the expected digest', () => {
		const fixture = readDecodeFixture();
		const results = decodeInChunks(fixture, 7 * 1024);

		expect(results.every((result) => result.error === null)).toBe(true);

		const decoded = concatenatedBytes(results);

		expect(decoded.length).toBe(DECODE_FIXTURE_DECODED_BYTES);
		expect(sha256Hex(decoded)).toBe(DECODE_FIXTURE_SHA256);
	});

	it('decodes the fixture in a single final push', () => {
		const fixture = readDecodeFixture();
		const results = decodeInChunks(fixture, fixture.length);

		expect(results).toHaveLength(1);
		expect(sha256Hex(concatenatedBytes(results))).toBe(DECODE_FIXTURE_SHA256);
	});

	it('reports an error for corrupted stream data', () => {
		const corrupted = new Uint8Array(readDecodeFixture());

		// A broken frame magic fails the first push deterministically. Corruption deep
		// inside block data can decode into wrong bytes without throwing; that case is
		// caught by the SHA-256 verification of the decoded output instead.
		corrupted[1] = (corrupted[1]! + 1) & 0xff;

		const results = decodeInChunks(corrupted, 16 * 1024);

		expect(results.some((result) => result.error !== null)).toBe(true);
		expect(concatenatedBytes(results).length).toBeLessThan(DECODE_FIXTURE_DECODED_BYTES);
	});

	it('reports an error when the stream ends truncated', () => {
		const fixture = readDecodeFixture();
		const truncated = fixture.subarray(0, fixture.length - 24);
		const results = decodeInChunks(truncated, 64 * 1024);

		expect(results.at(-1)?.error).toBeTruthy();
	});

	it('rejects pushes after the stream has failed', () => {
		const corrupted = new Uint8Array(readDecodeFixture());

		corrupted[1] = (corrupted[1]! + 1) & 0xff;

		const errors: string[] = [];
		const handlePush = createZstdPushHandler({
			onDecoded: () => {},
			onError: (message) => errors.push(message),
		});

		handlePush(corrupted.subarray(0, 16 * 1024), false);
		const errorsAfterFirstPush = errors.length;

		handlePush(corrupted.subarray(16 * 1024), true);

		expect(errorsAfterFirstPush).toBe(1);
		expect(errors.length).toBe(errorsAfterFirstPush + 1);
	});
});
