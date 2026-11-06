import { generateIdentifier } from '@/shared/messaging';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createSendOnlyChannel } from '@/shared/transport/channels/send-only';
import { createTransport } from '@/shared/transport/transport';
import type { TransportChannel } from '@/shared/transport/types';
import { DEFAULT_REQUEST_TIMEOUTS_MS } from '@/shared/transport/timeouts';
import type {
	EngineContextDiscovery,
	OffscreenDocumentApi,
	OffscreenDocumentSession,
} from '@/background/engine/offscreen-document-session';
import { createOffscreenDocumentSession } from '@/background/engine/offscreen-document-session';
import { decodeBase64, encodeBase64 } from './zstd-decode-protocol';
import type { ZstdDecoder } from './zstd-decoder';

export type OffscreenZstdDecoderHostOptions = {
	channel?: TransportChannel;
	// A shared session ties the relay's decoder usage into the common Offscreen
	// Document lifetime (the engine adapter may dispose while decoding runs).
	session?: OffscreenDocumentSession;
	offscreenApi?: OffscreenDocumentApi;
	discovery?: Partial<EngineContextDiscovery>;
	contextUrl?: string;
	ensureBudgetMs?: number;
};

const ZSTD_PUSH_BUDGET_MS: number = DEFAULT_REQUEST_TIMEOUTS_MS['zstd.push'] ?? 10_000;

// Chrome MV3 service workers have no Worker constructor, so zstd decoding runs
// in the offscreen document's decode worker and compressed pieces are pushed to
// it over the transport. Firefox keeps the direct in-background decoder; the
// choice is made at the background entrypoint.
//
// Every push is a single attempt: `zstd.push` mutates the decoder stream, so a
// lost response must never be retried against the same decoderId. Any push
// failure kills the local session; the download pipeline restarts the file with
// a fresh decoder.
export function createOffscreenZstdDecoderFactory(
	options: OffscreenZstdDecoderHostOptions = {},
): (maxOutputBytes: number) => ZstdDecoder {
	const session =
		options.session ??
		createOffscreenDocumentSession({
			offscreenApi: options.offscreenApi,
			discovery: options.discovery,
			contextUrl: options.contextUrl,
			ensureBudgetMs: options.ensureBudgetMs,
		});
	const transport = createTransport(
		createSendOnlyChannel(options.channel ?? createRuntimeChannel()),
	);
	const pushBudgetMs = ZSTD_PUSH_BUDGET_MS;

	function sendPush(
		decoderId: string,
		maxOutputBytes: number,
		chunk: Uint8Array,
		last: boolean,
		signal?: AbortSignal,
	): Promise<Uint8Array<ArrayBuffer>[]> {
		return transport
			.send(
				'zstd.push',
				{ decoderId, chunk: encodeBase64(chunk), last, maxDecodedBytes: maxOutputBytes },
				{ timeoutMs: pushBudgetMs, signal },
			)
			.then((result) => result.chunks.map(decodeBase64));
	}

	function sendClose(decoderId: string): void {
		// Best effort: the relay also reaps idle decoders, so a lost close (browser
		// teardown, missing document) must not surface as a download error.
		void transport.send('zstd.close', { decoderId }).catch(() => {});
	}

	return (maxOutputBytes: number) => {
		const decoderId = generateIdentifier();
		let retained = false;
		let dead = false;

		function markDead(): void {
			if (dead) {
				return;
			}

			dead = true;

			if (retained) {
				sendClose(decoderId);
				session.release();
			}
		}

		return {
			push: (chunk, last, signal) => {
				if (dead) {
					return Promise.reject(new Error('The offscreen decode session has already failed.'));
				}

				const retainStep = retained
					? Promise.resolve()
					: // The first push registers the decoder as a document user; the
						// session creates the document as part of retaining.
						session.retain().then(() => {
							retained = true;
						});

				return retainStep
					.then(() => sendPush(decoderId, maxOutputBytes, chunk, last, signal))
					.then(
						(chunks) => chunks,
						(error) => {
							// The push mutates the remote stream: any failure (lost
							// response, timeout, decode error, abort) makes the session
							// unusable.
							markDead();

							return Promise.reject(error);
						},
					);
			},
			destroy: () => markDead(),
		};
	};
}
