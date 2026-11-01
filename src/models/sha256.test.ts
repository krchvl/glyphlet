import { describe, expect, it } from 'vitest';

import { sha256Hex } from './sha256';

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
