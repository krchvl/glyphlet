// Hand-rolled because crypto.subtle is asynchronous and the catalog factory is synchronous;
// correctness is cross-checked against crypto.subtle in sha256.test.ts.

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
	0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
	0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
	0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
	0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
	0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INITIAL_STATE = new Uint32Array([
	0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

type Sha256State = {
	h: Uint32Array;
	w: Uint32Array;
};

// All reads stay within the fixed 64-word schedule and 8-word state; the check keeps that
// invariant verifiable under noUncheckedIndexedAccess.
function word(array: Uint32Array, index: number): number {
	const value = array.at(index);

	if (value === undefined) {
		throw new Error(`SHA-256 word index out of range: ${index}.`);
	}

	return value;
}

function createSha256State(): Sha256State {
	return {
		h: SHA256_INITIAL_STATE.slice(),
		w: new Uint32Array(64),
	};
}

function compressBlock(state: Sha256State, view: DataView, blockOffset: number): void {
	const { h, w } = state;

	for (let i = 0; i < 16; i++) {
		w[i] = view.getUint32(blockOffset + i * 4, false);
	}

	for (let i = 16; i < 64; i++) {
		const w15 = word(w, i - 15);
		const w2 = word(w, i - 2);

		const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
		const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);

		w[i] = (word(w, i - 16) + s0 + word(w, i - 7) + s1) >>> 0;
	}

	let a = word(h, 0);
	let b = word(h, 1);
	let c = word(h, 2);
	let d = word(h, 3);
	let e = word(h, 4);
	let f = word(h, 5);
	let g = word(h, 6);
	let round = word(h, 7);

	for (let i = 0; i < 64; i++) {
		const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
		const ch = (e & f) ^ (~e & g);
		const temp1 = (round + S1 + ch + word(SHA256_K, i) + word(w, i)) >>> 0;

		const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
		const maj = (a & b) ^ (a & c) ^ (b & c);
		const temp2 = (S0 + maj) >>> 0;

		round = g;
		g = f;
		f = e;
		e = (d + temp1) >>> 0;
		d = c;
		c = b;
		b = a;
		a = (temp1 + temp2) >>> 0;
	}

	h[0] = (word(h, 0) + a) >>> 0;
	h[1] = (word(h, 1) + b) >>> 0;
	h[2] = (word(h, 2) + c) >>> 0;
	h[3] = (word(h, 3) + d) >>> 0;
	h[4] = (word(h, 4) + e) >>> 0;
	h[5] = (word(h, 5) + f) >>> 0;
	h[6] = (word(h, 6) + g) >>> 0;
	h[7] = (word(h, 7) + round) >>> 0;
}

function digestFromState(state: Sha256State): string {
	let hex = '';

	for (let i = 0; i < 8; i++) {
		hex += word(state.h, i).toString(16).padStart(8, '0');
	}

	return hex;
}

export type Sha256Hasher = {
	update: (chunk: Uint8Array) => void;
	digestHex: () => string;
};

export function createSha256(): Sha256Hasher {
	const state = createSha256State();
	const pending = new Uint8Array(64);
	let pendingLength = 0;
	let byteLength = 0;
	let finalized = false;

	function compress(source: Uint8Array, offset: number): void {
		const view = new DataView(source.buffer, source.byteOffset + offset, 64);

		compressBlock(state, view, 0);
	}

	return {
		update(chunk) {
			if (finalized) {
				throw new Error('Cannot update the SHA-256 hasher after it produced the digest.');
			}

			byteLength += chunk.length;

			let offset = 0;

			if (pendingLength > 0) {
				const taken = Math.min(64 - pendingLength, chunk.length);

				pending.set(chunk.subarray(0, taken), pendingLength);
				pendingLength += taken;
				offset = taken;

				if (pendingLength === 64) {
					compress(pending, 0);
					pendingLength = 0;
				}
			}

			while (offset + 64 <= chunk.length) {
				compress(chunk, offset);
				offset += 64;
			}

			const remaining = chunk.length - offset;

			if (remaining > 0) {
				pending.set(chunk.subarray(offset), 0);
				pendingLength = remaining;
			}
		},

		digestHex() {
			if (finalized) {
				throw new Error('The SHA-256 digest has already been produced.');
			}

			finalized = true;

			const tailLength = pendingLength < 56 ? 64 : 128;
			const tail = new Uint8Array(tailLength);

			tail.set(pending.subarray(0, pendingLength));
			tail[pendingLength] = 0x80;

			const bitLength = byteLength * 8;
			const view = new DataView(tail.buffer);
			view.setUint32(tailLength - 8, Math.floor(bitLength / 0x1_0000_0000), false);
			view.setUint32(tailLength - 4, bitLength >>> 0, false);

			compress(tail, 0);

			if (tailLength === 128) {
				compress(tail, 64);
			}

			return digestFromState(state);
		},
	};
}

export function sha256Hex(data: Uint8Array): string {
	const hasher = createSha256();

	hasher.update(data);

	return hasher.digestHex();
}
