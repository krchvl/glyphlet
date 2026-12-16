import { describe, expect, it, vi } from 'vitest';
import { createTranslationAdmission } from './translation-admission';
import type { TranslationService } from './translation-service';
import { createProtocolError } from '@/shared/messaging';

const payload = {
	sourceLanguage: 'en',
	targetLanguage: 'es',
	segmentId: 'segment',
	format: 'text' as const,
	generation: 0,
	text: 'Hello.',
};
const result = {
	sourceLanguage: 'en',
	targetLanguage: 'es',
	translatedText: 'Hola.',
	route: { languages: ['en', 'es'], modelIds: ['en-es'] },
};

function harness() {
	const releases: Array<() => void> = [];
	const service: TranslationService = {
		start: vi.fn(async () => {
			await new Promise<void>((resolve) => releases.push(resolve));
			return result;
		}),
		cancel: vi.fn(async () => ({ cancelled: true })),
	};
	const admission = createTranslationAdmission(service, 1);
	return {
		admission,
		service,
		release() {
			releases.shift()?.();
		},
	};
}

describe('translation admission', () => {
	it('revalidates queued document generations immediately before TranslationService', async () => {
		const h = harness();
		const first = h.admission.start(payload, 'first', 'owner-a');
		await vi.waitFor(() => expect(h.service.start).toHaveBeenCalledTimes(1));
		let current = true;
		const queued = h.admission.start(payload, 'queued', 'owner-b', async () => {
			if (!current) throw createProtocolError('STALE_DOCUMENT_SESSION', 'Superseded.');
		});
		const rejection = expect(queued).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
		current = false;
		h.release();
		await first;
		await rejection;
		expect(h.service.start).toHaveBeenCalledTimes(1);
	});

	it('cancels only the requested operation of the exact document session', async () => {
		const h = harness();
		const first = h.admission.start(payload, 'first', 'tab:7:frame:1:session:old');
		await vi.waitFor(() => expect(h.service.start).toHaveBeenCalledTimes(1));
		const second = h.admission.start(payload, 'second', 'tab:7:frame:1:session:old');
		const rejection = expect(second).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		expect(await h.admission.cancelOwned('second', 'tab:7:frame:1:session:new')).toBe(false);
		expect(await h.admission.cancelOwned('second', 'tab:7:frame:1:session:old')).toBe(true);
		await rejection;
		expect(h.service.cancel).not.toHaveBeenCalled();
		h.release();
		await first;
	});

	it('cancels an admitted request while its authorization check is pending', async () => {
		const h = harness();
		let authorize: () => void = () => undefined;
		const check = new Promise<void>((resolve) => {
			authorize = resolve;
		});
		const operation = h.admission.start(payload, 'first', 'owner', () => check);
		const rejection = expect(operation).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
		expect(await h.admission.cancelOwned('first', 'owner')).toBe(true);
		authorize();
		await rejection;
		expect(h.service.start).not.toHaveBeenCalled();
	});
});
