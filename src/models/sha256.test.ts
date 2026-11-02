import { describe, expect, it } from 'vitest';

import { createSha256, sha256Hex } from './sha256';

function bytesOf(value: string): Uint8Array {
	return new TextEncoder().encode(value);
}

function digestWithSubtle(data: Uint8Array<ArrayBuffer>): Promise<string> {
	return crypto.subtle.digest('SHA-256', data).then((digest) => {
		return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
	});
}

// Known-answer vectors from NIST CSRC sample results / RFC 6234.
describe('sha256Hex', () => {
	it('hashes the empty input', () => {
		expect(sha256Hex(new Uint8Array(0))).toBe(
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
		);
	});

	it('hashes a short input', () => {
		expect(sha256Hex(new TextEncoder().encode('abc'))).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		);
	});

	it('hashes a multi-block input', () => {
		expect(
			sha256Hex(
				new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
			),
		).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
	});

	it('hashes one million "a" characters', () => {
		expect(sha256Hex(new TextEncoder().encode('a'.repeat(1_000_000)))).toBe(
			'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
		);
	});

	// Padding edge lengths around the 55/56/64-byte block boundaries.
	it.each([0, 1, 3, 31, 32, 54, 55, 56, 57, 63, 64, 65, 127, 128, 1000, 4096])(
		'matches crypto.subtle for %i random bytes',
		async (length) => {
			const data = new Uint8Array(length);
			crypto.getRandomValues(data);

			const actual = sha256Hex(data);
			const expected = await crypto.subtle.digest('SHA-256', data);
			const expectedHex = [...new Uint8Array(expected)]
				.map((byte) => byte.toString(16).padStart(2, '0'))
				.join('');

			expect(actual).toBe(expectedHex);
		},
	);
});

describe('createSha256', () => {
	it('hashes the NIST sample vectors incrementally', () => {
		const hasher = createSha256();
		hasher.update(bytesOf('abc'));
		expect(hasher.digestHex()).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		);

		const twoBlock = createSha256();
		twoBlock.update(bytesOf('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'));
		expect(twoBlock.digestHex()).toBe(
			'248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
		);
	});

	it('hashes the empty input', () => {
		const hasher = createSha256();
		hasher.update(new Uint8Array(0));

		expect(hasher.digestHex()).toBe(
			'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
		);
	});

	it.each([
		['3 bytes', 3, [1, 2]],
		['55 bytes', 55, [7, 20, 28]],
		['56 bytes', 56, [1, 55]],
		['63 bytes', 63, [30, 33]],
		['64 bytes', 64, [64]],
		['65 bytes', 65, [32, 32, 1]],
		['one million bytes', 1_000_000, [65_536, 131_072, 999_999]],
	])('matches the one-shot hash for %s fed in uneven chunks', (_label, length, chunkSizes) => {
		const data = bytesOf('a'.repeat(length));
		const hasher = createSha256();

		let offset = 0;
		for (const size of chunkSizes) {
			hasher.update(data.subarray(offset, offset + size));
			offset += size;
		}
		hasher.update(data.subarray(offset));

		expect(hasher.digestHex()).toBe(sha256Hex(data));
	});

	it('matches crypto.subtle for random data split into random chunks', async () => {
		const length = 10_000 + Math.floor(Math.random() * 1_000);
		const data = new Uint8Array(length);
		crypto.getRandomValues(data);

		const hasher = createSha256();
		let offset = 0;
		while (offset < length) {
			const size = 1 + Math.floor(Math.random() * 200);
			hasher.update(data.subarray(offset, offset + size));
			offset += size;
		}

		expect(hasher.digestHex()).toBe(await digestWithSubtle(data));
	});

	it('rejects update after the digest was produced', () => {
		const hasher = createSha256();
		hasher.update(bytesOf('abc'));
		hasher.digestHex();

		expect(() => hasher.update(bytesOf('abc'))).toThrow();
	});

	it('rejects a second digest', () => {
		const hasher = createSha256();
		hasher.update(bytesOf('abc'));
		hasher.digestHex();

		expect(() => hasher.digestHex()).toThrow();
	});
});
