import { readFileSync } from 'node:fs';

// The committed fixture is the source of truth: decode-fixture.zst decodes to
// DECODE_FIXTURE_DECODED_BYTES with DECODE_FIXTURE_SHA256. Regenerating it changes
// both constants. This helper is test-only and must not be imported at runtime.
export const DECODE_FIXTURE_SHA256 =
	'1b454b902c23ba47e4ac8c9eb5b0f0f0815e79e4082ee1955e24710c74736877';

export const DECODE_FIXTURE_DECODED_BYTES = 327680;

let cachedFixture: Uint8Array<ArrayBuffer> | null = null;

export function readDecodeFixture(): Uint8Array<ArrayBuffer> {
	if (!cachedFixture) {
		const raw = readFileSync(new URL('./fixtures/decode-fixture.zst', import.meta.url));

		cachedFixture = new Uint8Array(
			raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
		);
	}

	return cachedFixture;
}

import { vi } from 'vitest';

import { createZstdPushHandler } from './zstd-decode-worker-core';
import type { ZstdDecoder } from './zstd-decoder';

// Runs the real fzstd decode logic in-process: the browser worker is not
// available under vitest, and the decode contract under test is the push
// handler's.
export function createInlineZstdDecoder(
	options: { maxOutputBytes?: number; signal?: AbortSignal } = {},
): ZstdDecoder {
	let handlePush: ((chunk: Uint8Array, last: boolean) => void) | null = null;
	let collected: Uint8Array<ArrayBuffer>[] = [];
	let failure: string | null = null;
	let destroyed = false;

	const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

	return {
		push: async (chunk: Uint8Array, last: boolean, signal?: AbortSignal) => {
			if (destroyed) {
				throw new Error('The zstd decoder has been destroyed.');
			}

			if (signal?.aborted) {
				throw abortError();
			}

			if (!handlePush) {
				handlePush = createZstdPushHandler(
					{
						onDecoded: (chunks) => {
							collected.push(...chunks);
						},
						onError: (message) => {
							failure = message;
						},
					},
					options.maxOutputBytes,
				);
			}

			collected = [];
			failure = null;

			const pushPromise = new Promise<Uint8Array<ArrayBuffer>[]>((resolve, reject) => {
				const onAbort = () => reject(abortError());

				if (signal) {
					signal.addEventListener('abort', onAbort, { once: true });
				}

				try {
					handlePush!(chunk, last);
				} catch (error) {
					if (signal) {
						signal.removeEventListener('abort', onAbort);
					}

					reject(error instanceof Error ? error : new Error(String(error)));

					return;
				}

				if (signal) {
					signal.removeEventListener('abort', onAbort);
				}

				if (failure) {
					reject(new Error(failure));

					return;
				}

				resolve(collected);
			});

			if (!signal) {
				return pushPromise;
			}

			return pushPromise.finally(() => {
				if (signal.aborted) {
					destroyed = true;
				}
			});
		},
		destroy: vi.fn(() => {
			destroyed = true;
		}),
	};
}
