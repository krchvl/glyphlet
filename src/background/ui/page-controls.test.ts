import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { PageControlState } from '@/shared/messaging';
import {
	AUTO_POPUP_STORAGE_KEY,
	PAGE_PROMPTED_STORAGE_KEY,
	PAGE_CARD_STORAGE_KEY,
} from '@/shared/page-controls';
import { createDocumentSessionRegistry } from './document-session-registry';
import { createPageControls } from './page-controls';

const { send, destroy } = vi.hoisted(() => ({ send: vi.fn(), destroy: vi.fn() }));
vi.mock('@/shared/transport', () => ({ createTabTransport: () => ({ send, destroy }) }));

function control(): PageControlState {
	return {
		sessionId: 'document',
		origin: 'https://example.com',
		declaredLanguage: 'en',
		sourceLanguage: 'en',
		targetLanguage: 'es',
		phase: 'ready',
		message: null,
		autoEligible: true,
		autoTranslate: false,
		revoked: false,
		snapshot: {
			state: 'idle',
			sourceLanguage: null,
			targetLanguage: null,
			counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
			hasAppliedContent: false,
			hasRestorationConflicts: false,
			error: null,
		},
	};
}

async function harness() {
	const sessions = createDocumentSessionRegistry(null);
	await sessions.register(1, { sessionId: 'document' });
	const resolveActiveTab = vi.fn(async () => ({ tabId: 1 }));
	const hasPageAccess = vi.fn(async () => true);
	const page = control();
	send.mockResolvedValue({ control: page });
	const focused = vi.fn(
		async (): Promise<Browser.windows.Window> =>
			({ id: 2, focused: true }) as Browser.windows.Window,
	);
	vi.spyOn(browser.windows, 'getLastFocused').mockImplementation(focused);
	const contexts = vi.fn(async (): Promise<Array<{ contextType: string }>> => []);
	vi.spyOn(browser.runtime, 'getContexts').mockImplementation(contexts);
	const getTab = vi.fn(
		async (): Promise<Browser.tabs.Tab> => ({ id: 1, windowId: 2 }) as Browser.tabs.Tab,
	);
	vi.spyOn(browser.tabs, 'get').mockImplementation(getTab);
	const open = vi.spyOn(browser.action, 'openPopup').mockResolvedValue();
	const controls = createPageControls({
		sessions,
		resolveActiveTab,
		inject: vi.fn(),
		hasPageAccess,
	});

	return { controls, sessions, resolveActiveTab, hasPageAccess, page, focused, contexts, open };
}

beforeEach(() => {
	fakeBrowser.reset();
	vi.restoreAllMocks();
	send.mockReset();
});

describe('automatic page popup', () => {
	it('opens once per origin and keeps the marker across background restarts', async () => {
		const { controls, open } = await harness();
		await controls.checkAutomatic();
		await controls.checkAutomatic();

		expect(open).toHaveBeenCalledExactlyOnceWith({ windowId: 2 });
		expect(await browser.storage.session.get(PAGE_CARD_STORAGE_KEY + '1:document')).toEqual({
			[PAGE_CARD_STORAGE_KEY + '1:document']: true,
		});
		const restarted = await harness();
		await restarted.controls.checkAutomatic();
		expect(restarted.open).toHaveBeenCalledTimes(1);
	});

	it('does not open in an unfocused window or without site access', async () => {
		const { controls, focused, hasPageAccess, open } = await harness();
		focused.mockResolvedValue({ id: 2, focused: false } as Browser.windows.Window);
		await controls.checkAutomatic();
		focused.mockResolvedValue({ id: 2, focused: true } as Browser.windows.Window);
		hasPageAccess.mockResolvedValue(false);
		await controls.checkAutomatic();

		expect(open).not.toHaveBeenCalled();
	});

	it('honours the global switch, language/site eligibility and active translation', async () => {
		const { controls, page, open } = await harness();
		await browser.storage.local.set({ [AUTO_POPUP_STORAGE_KEY]: false });
		await controls.checkAutomatic();
		await browser.storage.local.set({ [AUTO_POPUP_STORAGE_KEY]: true });
		page.autoEligible = false;
		await controls.checkAutomatic();
		page.autoEligible = true;
		page.phase = 'translating';
		await controls.checkAutomatic();

		expect(open).not.toHaveBeenCalled();
	});

	it('does not interrupt an already open popup', async () => {
		const { controls, contexts, open } = await harness();
		contexts.mockResolvedValue([{ contextType: 'POPUP' }]);
		await controls.checkAutomatic();

		expect(open).not.toHaveBeenCalled();
		expect(
			(await browser.storage.session.get(PAGE_PROMPTED_STORAGE_KEY))[PAGE_PROMPTED_STORAGE_KEY],
		).toEqual(['https://example.com']);
	});

	it('does not retry a browser rejection and removes its expansion marker', async () => {
		const { controls, open } = await harness();
		open.mockRejectedValue(new Error('Popup blocked'));
		await controls.checkAutomatic();
		await controls.checkAutomatic();

		expect(open).toHaveBeenCalledOnce();
		expect(await browser.storage.session.get(PAGE_CARD_STORAGE_KEY + '1:document')).toEqual({});
	});

	it('rejects an automatic proposal if the tab or document changed while reading state', async () => {
		const { controls, sessions, open } = await harness();
		send.mockImplementation(async () => {
			await sessions.register(1, { sessionId: 'new-document' });
			return { control: control() };
		});
		await controls.checkAutomatic();

		expect(open).not.toHaveBeenCalled();
	});

	it('serializes concurrent auto checks', async () => {
		const { controls, open } = await harness();
		await Promise.all([
			controls.checkAutomatic(),
			controls.checkAutomatic(),
			controls.checkAutomatic(),
		]);

		expect(open).toHaveBeenCalledOnce();
	});
});
