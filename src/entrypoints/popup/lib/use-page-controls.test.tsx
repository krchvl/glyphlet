// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { PageControlStateResult } from '@/shared/messaging';
import { PAGE_CARD_STORAGE_KEY, PAGE_OFFER_DISMISSED_STORAGE_KEY } from '@/shared/page-controls';
import type { PopupBackend } from './backend';
import { usePageControls } from './use-page-controls';

function page(tabId: number, sessionId: string): PageControlStateResult {
	return {
		tabId,
		control: {
			sessionId,
			origin: `https://site-${tabId}.example`,
			declaredLanguage: 'en',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			phase: 'ready',
			message: null,
			snapshot: {
				state: 'idle',
				sourceLanguage: null,
				targetLanguage: null,
				counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
				hasAppliedContent: false,
				hasRestorationConflicts: false,
				error: null,
			},
			autoEligible: true,
			autoTranslate: false,
			revoked: false,
		},
	};
}

async function harness(initial = page(1, 'document-a')) {
	let active = initial;
	const backend = {
		getPageControl: vi.fn(async () => active),
		controlPage: vi.fn<PopupBackend['controlPage']>(),
	};
	const view = renderHook(() => usePageControls(backend));
	const { result } = view;
	await waitFor(() => expect(result.current.loaded).toBe(true));

	async function switchPage(next: PageControlStateResult) {
		active = next;
		await act(async () => {
			await fakeBrowser.tabs.onActivated.trigger({ tabId: next.tabId!, windowId: 1 });
		});
		await waitFor(() => expect(result.current.control?.sessionId).toBe(next.control?.sessionId));
	}

	function startCommand() {
		let command: Promise<void>;
		act(() => {
			command = result.current.command({ action: 'cancel' });
		});
		return command!;
	}

	return { backend, result, view, switchPage, startCommand };
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

beforeEach(() => {
	fakeBrowser.reset();
});

describe('page control command identity', () => {
	it('expands only the document the automatic offer opened', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '1:document-a']: true });

		const { result, switchPage } = await harness();

		await waitFor(() => expect(result.current.expanded).toBe(true));

		await switchPage(page(1, 'next-document'));

		await waitFor(() => expect(result.current.expanded).toBe(false));
	});

	it('consumes the offer so the same document reopens on the launcher', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '1:document-a']: true });

		const first = await harness();
		await waitFor(() => expect(first.result.current.expanded).toBe(true));
		await waitFor(async () =>
			expect(await browser.storage.session.get(PAGE_CARD_STORAGE_KEY + '1:document-a')).toEqual({}),
		);
		first.view.unmount();

		const second = await harness();

		await waitFor(() => expect(second.result.current.loaded).toBe(true));
		expect(second.result.current.expanded).toBe(false);
	});

	it('keeps a document without a stored expansion on the compact launcher', async () => {
		const eligible = page(1, 'document-a');
		eligible.control!.autoEligible = true;

		const { result } = await harness(eligible);

		await waitFor(() => expect(result.current.loaded).toBe(true));
		expect(result.current.expanded).toBe(false);
	});

	it('does not automatically show the offer on later pages after the user hides it', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '1:document-a']: true });

		const { result, switchPage } = await harness();
		await waitFor(() => expect(result.current.expanded).toBe(true));

		act(() => result.current.toggle(false));

		await waitFor(async () =>
			expect(await browser.storage.local.get(PAGE_OFFER_DISMISSED_STORAGE_KEY)).toEqual({
				[PAGE_OFFER_DISMISSED_STORAGE_KEY]: true,
			}),
		);

		await switchPage(page(1, 'next-document'));

		await waitFor(() => expect(result.current.expanded).toBe(false));
	});

	it('reopens a settled translated page on the compact launcher', async () => {
		const translated = page(1, 'document-a');
		translated.control!.phase = 'translated';
		translated.control!.snapshot.state = 'translated';
		translated.control!.snapshot.hasAppliedContent = true;
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '1:document-a']: true });

		const { result } = await harness(translated);

		await waitFor(() => expect(result.current.loaded).toBe(true));
		expect(result.current.expanded).toBe(false);
	});

	it('keeps the restored screen while the page translation still runs', async () => {
		const translating = page(1, 'document-a');
		translating.control!.phase = 'translating';
		translating.control!.snapshot.state = 'translating';
		translating.control!.snapshot.hasAppliedContent = true;
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '1:document-a']: true });

		const { result } = await harness(translating);

		await waitFor(() => expect(result.current.expanded).toBe(true));
	});

	it.each([page(2, 'document-b'), page(1, 'replacement-a')])(
		'ignores an old command error after switching to $control.sessionId',
		async (next) => {
			const { backend, result, switchPage, startCommand } = await harness();
			const pending = Promise.withResolvers<PageControlStateResult>();
			backend.controlPage.mockReturnValueOnce(pending.promise);
			const command = startCommand();
			expect(result.current.busy).toBe(true);
			await switchPage(next);
			expect(result.current.busy).toBe(false);

			await act(async () => {
				pending.reject({ code: 'RESOURCE_UNAVAILABLE' });
				await command;
			});

			expect(result.current.error).toBeNull();
			expect(result.current.control?.sessionId).toBe(next.control?.sessionId);
		},
	);

	it.each(['resolve', 'reject'] as const)(
		'does not clear a new document command when the old command %ss',
		async (outcome) => {
			const { backend, result, switchPage, startCommand } = await harness();
			const oldPending = Promise.withResolvers<PageControlStateResult>();
			const newPending = Promise.withResolvers<PageControlStateResult>();
			backend.controlPage
				.mockReturnValueOnce(oldPending.promise)
				.mockReturnValueOnce(newPending.promise);
			const oldCommand = startCommand();
			await switchPage(page(2, 'document-b'));
			const newCommand = startCommand();

			await act(async () => {
				if (outcome === 'resolve') oldPending.resolve(page(1, 'document-a'));
				else oldPending.reject({ code: 'RESOURCE_UNAVAILABLE' });
				await oldCommand;
			});

			expect(result.current.busy).toBe(true);
			expect(result.current.error).toBeNull();
			expect(result.current.tabId).toBe(2);
			await act(async () => {
				newPending.reject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });
				await newCommand;
			});
			expect(result.current.busy).toBe(false);
			expect(result.current.error).toBe('This language pair is not available.');
		},
	);

	it('ignores an old error after returning to the original document', async () => {
		const { backend, result, switchPage, startCommand } = await harness();
		const pending = Promise.withResolvers<PageControlStateResult>();
		backend.controlPage.mockReturnValueOnce(pending.promise);
		const command = startCommand();
		await switchPage(page(2, 'document-b'));
		await switchPage(page(1, 'document-a'));

		await act(async () => {
			pending.reject({ code: 'RESOURCE_UNAVAILABLE' });
			await command;
		});

		expect(result.current.error).toBeNull();
		expect(result.current.busy).toBe(false);
	});

	it('ignores a read failure superseded by a successful command on the same document', async () => {
		const { backend, result, startCommand } = await harness();
		const read = Promise.withResolvers<PageControlStateResult>();
		backend.getPageControl.mockReturnValueOnce(read.promise);
		await act(async () => {
			await fakeBrowser.tabs.onActivated.trigger({ tabId: 1, windowId: 1 });
		});

		backend.controlPage.mockResolvedValueOnce(page(1, 'document-a'));
		await act(async () => {
			await startCommand();
		});
		await act(async () => {
			read.reject(new Error('Obsolete read failed.'));
		});

		expect(result.current.error).toBeNull();
		expect(result.current.busy).toBe(false);
		expect(result.current.control?.sessionId).toBe('document-a');
	});

	it('keeps a newer command pending when an older command on the same document fails', async () => {
		const { backend, result, startCommand } = await harness();
		const oldPending = Promise.withResolvers<PageControlStateResult>();
		const newPending = Promise.withResolvers<PageControlStateResult>();
		backend.controlPage
			.mockReturnValueOnce(oldPending.promise)
			.mockReturnValueOnce(newPending.promise);
		const oldCommand = startCommand();
		const newCommand = startCommand();

		await act(async () => {
			oldPending.reject({ code: 'RESOURCE_UNAVAILABLE' });
			await oldCommand;
		});

		expect(result.current.busy).toBe(true);
		expect(result.current.error).toBeNull();
		await act(async () => {
			newPending.resolve(page(1, 'document-a'));
			await newCommand;
		});
		expect(result.current.busy).toBe(false);
	});
});
