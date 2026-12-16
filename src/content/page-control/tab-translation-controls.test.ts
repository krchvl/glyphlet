import { describe, expect, it, vi } from 'vitest';
import type { ContentController } from '../content-controller';
import type { PageStateSnapshot } from '@/shared/messaging';
import { createTabTranslationControls } from './tab-translation-controls';

const original: PageStateSnapshot = {
	state: 'idle',
	sourceLanguage: null,
	targetLanguage: null,
	counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
	hasAppliedContent: false,
	hasRestorationConflicts: false,
	error: null,
};
const translated: PageStateSnapshot = {
	...original,
	state: 'translated',
	counts: { ...original.counts, applied: 1 },
	hasAppliedContent: true,
};

function harness(send: ReturnType<typeof vi.fn>) {
	const local = { snapshot: () => original, dispose: vi.fn() };
	const controls = createTabTranslationControls(local, send as ContentController['send'], 'top');

	return { controls, local };
}

describe('tab translation controls', () => {
	it('reads translated child content even when the local document is original', async () => {
		const send = vi.fn().mockResolvedValue({ tabId: 1, state: translated });
		const { controls } = harness(send);
		await Promise.all([controls.refresh(), controls.refresh()]);

		expect(send).toHaveBeenCalledExactlyOnceWith('translation.page.state', { sessionId: 'top' });
		expect(controls.snapshot()).toEqual(translated);
	});

	it('ignores a pending state response after tab-wide cancellation', async () => {
		const pending = Promise.withResolvers<{ tabId: number; state: PageStateSnapshot }>();
		const send = vi.fn().mockImplementation(async (type: string) => {
			if (type === 'translation.page.cancel') return { tabId: 1, stopped: true };
			return { tabId: 1, state: original };
		});
		send.mockImplementationOnce(() => pending.promise);
		const { controls } = harness(send);
		const refresh = controls.refresh();
		await controls.stop();
		pending.resolve({ tabId: 1, state: translated });
		await refresh;

		expect(send).toHaveBeenCalledWith('translation.page.cancel', { sessionId: 'top' });
		expect(controls.snapshot()).toEqual(original);
	});

	it('preserves a partial tab restoration verdict and refreshes the aggregate snapshot', async () => {
		const send = vi.fn().mockImplementation(async (type: string) => {
			if (type === 'translation.page.restore') return { tabId: 1, restored: false };
			return { tabId: 1, state: translated };
		});
		const { controls } = harness(send);

		expect(await controls.restore()).toEqual({ restored: false });
		expect(controls.snapshot().hasAppliedContent).toBe(true);
	});

	it('rejects late snapshots after disposal and stops polling', async () => {
		const pending = Promise.withResolvers<{ tabId: number; state: PageStateSnapshot }>();
		const send = vi.fn().mockReturnValue(pending.promise);
		const { controls, local } = harness(send);
		const refresh = controls.refresh();
		controls.dispose();
		pending.resolve({ tabId: 1, state: translated });
		await refresh;
		await controls.refresh();

		expect(controls.snapshot()).toEqual(original);
		expect(send).toHaveBeenCalledOnce();
		expect(local.dispose).toHaveBeenCalledOnce();
	});
});
