import { createProtocolError } from '@/shared/messaging';
import type { TranslationResult, TranslationStartPayload } from '@/shared/messaging';
import type { TranslationService } from './translation-service';

type Entry = {
	requestId: string;
	ownerKey: string;
	payload: TranslationStartPayload;
	resolve: (result: TranslationResult) => void;
	reject: (error: unknown) => void;
	validate?: () => Promise<void>;
	cancelled: boolean;
	dispatched: boolean;
};

export function createTranslationAdmission(service: TranslationService, concurrency = 4) {
	const queued: Entry[] = [];
	const active = new Map<string, Entry>();

	function pump() {
		while (active.size < concurrency && queued.length > 0) {
			const entry = queued.shift()!;
			active.set(entry.requestId, entry);
			void (async () => {
				await entry.validate?.();
				if (entry.cancelled)
					throw createProtocolError('REQUEST_CANCELLED', 'The document translation was cancelled.');

				entry.dispatched = true;
				return service.start(entry.payload, {
					requestId: entry.requestId,
					ownerKey: entry.ownerKey,
				});
			})()
				.then(entry.resolve, entry.reject)
				.finally(() => {
					active.delete(entry.requestId);
					pump();
				});
		}
	}

	async function cancel(requestId: string, ownerKey: string): Promise<boolean> {
		const index = queued.findIndex(
			(entry) => entry.requestId === requestId && entry.ownerKey === ownerKey,
		);

		if (index >= 0) {
			const [entry] = queued.splice(index, 1);
			entry!.reject(
				createProtocolError('REQUEST_CANCELLED', 'The document translation was cancelled.'),
			);
			return true;
		}

		const entry = active.get(requestId);
		if (!entry || entry.ownerKey !== ownerKey) return false;

		entry.cancelled = true;
		return entry.dispatched
			? (await service.cancel({ targetRequestId: requestId }, { ownerKey })).cancelled
			: true;
	}

	return {
		start(
			payload: TranslationStartPayload,
			requestId: string,
			ownerKey: string,
			validate?: () => Promise<void>,
		): Promise<TranslationResult> {
			if (active.has(requestId) || queued.some((entry) => entry.requestId === requestId))
				return Promise.reject(
					createProtocolError('INVALID_PAYLOAD', 'Duplicate translation request.'),
				);
			if (queued.filter((entry) => entry.ownerKey === ownerKey).length >= 2)
				return Promise.reject(
					createProtocolError(
						'QUEUE_FULL',
						'The document already has pending translation requests.',
					),
				);

			return new Promise((resolve, reject) => {
				queued.push({
					payload,
					requestId,
					ownerKey,
					resolve,
					reject,
					validate,
					cancelled: false,
					dispatched: false,
				});
				pump();
			});
		},
		cancel,
		async cancelOwned(requestId: string, prefix: string) {
			const entry = [...queued, ...active.values()].find(
				(entry) => entry.requestId === requestId && entry.ownerKey === prefix,
			);
			return entry ? cancel(requestId, entry.ownerKey) : false;
		},
		async cancelDocument(prefix: string) {
			const entries = [...queued, ...active.values()].filter((entry) =>
				entry.ownerKey.startsWith(prefix),
			);
			await Promise.allSettled(entries.map((entry) => cancel(entry.requestId, entry.ownerKey)));
		},
	};
}

export type TranslationAdmission = ReturnType<typeof createTranslationAdmission>;
