import type { MessageRouter } from '@/background/message-router';
import type { PageControlPayload, PageControlStateResult } from '@/shared/messaging';
import { createProtocolError } from '@/shared/messaging';
import { createTabTransport } from '@/shared/transport';
import type { TabsMessageSender } from '@/shared/transport';
import {
	AUTO_POPUP_STORAGE_KEY,
	PAGE_CARD_STORAGE_KEY,
	PAGE_OFFER_DISMISSED_STORAGE_KEY,
	PAGE_PROMPTED_STORAGE_KEY,
} from '@/shared/page-controls';
import type { DocumentSessionRegistry } from './document-session-registry';
import type { ContentScriptInjector } from '../inject-content-scripts';
import type { ResolvedActiveTab } from '../tabs/active-tab';

export type PageControls = {
	register: (router: MessageRouter) => void;
	checkAutomatic: () => Promise<void>;
	start: () => void;
	stop: () => void;
};

export function createPageControls(deps: {
	sessions: DocumentSessionRegistry;
	resolveActiveTab: () => Promise<ResolvedActiveTab>;
	inject: ContentScriptInjector;
	hasPageAccess: () => Promise<boolean>;
	sendMessage?: TabsMessageSender;
}): PageControls {
	let stopped = false;
	let generation = 0;
	let checking: Promise<void> | null = null;
	let requested = false;

	const readState = async (): Promise<PageControlStateResult> => {
		const { tabId } = await deps.resolveActiveTab();

		if (tabId === null) {
			return { tabId, control: null };
		}

		try {
			let session = await deps.sessions.get(tabId);

			if (!session) {
				if (!(await deps.hasPageAccess())) {
					return { tabId, control: null };
				}

				await deps.inject(tabId);

				for (let attempt = 0; attempt < 3 && !session; attempt += 1) {
					await new Promise<void>((resolve) => setTimeout(resolve, 100));
					session = await deps.sessions.get(tabId);
				}
			}

			if (!session) {
				return { tabId, control: null };
			}

			const transport = createTabTransport(
				{ tabId, frameId: 0 },
				{ sendMessage: deps.sendMessage },
			);

			try {
				const result = await transport.send('translation.page.runtimeControlState', {
					tabId,
					sessionId: session.sessionId,
				});
				const active = await deps.resolveActiveTab();
				const latest = await deps.sessions.get(tabId);

				if (active.tabId !== tabId || latest?.sessionId !== session.sessionId) {
					return { tabId: active.tabId, control: null };
				}

				return { tabId, control: result.control };
			} finally {
				transport.destroy();
			}
		} catch {
			return { tabId, control: null };
		}
	};

	const control = async (payload: PageControlPayload): Promise<PageControlStateResult> => {
		const active = await deps.resolveActiveTab();
		const session = await deps.sessions.get(payload.expectedTabId);

		if (active.tabId !== payload.expectedTabId || session?.sessionId !== payload.sessionId) {
			throw createProtocolError(
				'STALE_DOCUMENT_SESSION',
				'The active page changed. Open the page controls again.',
			);
		}

		const transport = createTabTransport(
			{ tabId: payload.expectedTabId, frameId: 0 },
			{ sendMessage: deps.sendMessage },
		);

		try {
			const result = await transport.send('translation.page.runtimeControl', {
				...payload,
				tabId: payload.expectedTabId,
			});
			return { tabId: payload.expectedTabId, control: result.control };
		} finally {
			transport.destroy();
		}
	};

	const automatic = async () => {
		const token = generation;
		const current = () => !stopped && token === generation;

		if (!current() || !(await deps.hasPageAccess())) {
			return;
		}

		const stored = await browser.storage.local.get(AUTO_POPUP_STORAGE_KEY);

		if (!current() || stored[AUTO_POPUP_STORAGE_KEY] === false) {
			return;
		}

		const focused = await browser.windows.getLastFocused();

		if (!current() || !focused.focused) {
			return;
		}

		const result = await readState();
		const page = result.control;

		if (
			!current() ||
			result.tabId === null ||
			!page ||
			!page.autoEligible ||
			page.phase !== 'ready' ||
			page.snapshot.hasAppliedContent
		) {
			return;
		}

		const session = await browser.storage.session.get(PAGE_PROMPTED_STORAGE_KEY);
		const seen = Array.isArray(session[PAGE_PROMPTED_STORAGE_KEY])
			? (session[PAGE_PROMPTED_STORAGE_KEY] as unknown[])
			: [];

		if (!current() || seen.includes(page.origin)) {
			return;
		}

		const contexts = await browser.runtime.getContexts({ contextTypes: ['POPUP'] });
		const active = await deps.resolveActiveTab();
		const document = await deps.sessions.get(result.tabId);
		const currentWindow = await browser.windows.getLastFocused();
		const tab = await browser.tabs.get(result.tabId);
		const latest = await browser.storage.local.get(AUTO_POPUP_STORAGE_KEY);

		const fresh = await readState();

		if (
			!fresh.control?.autoEligible ||
			fresh.control.sessionId !== page.sessionId ||
			fresh.control.phase !== 'ready' ||
			!current() ||
			active.tabId !== result.tabId ||
			document?.sessionId !== page.sessionId ||
			!currentWindow.focused ||
			tab.windowId !== focused.id ||
			currentWindow.id !== focused.id ||
			latest[AUTO_POPUP_STORAGE_KEY] === false
		) {
			return;
		}

		if (!(await deps.hasPageAccess()) || !current()) {
			return;
		}

		if (!current() || contexts.length > 0) {
			return;
		}

		await browser.storage.session.set({ [PAGE_PROMPTED_STORAGE_KEY]: [...seen, page.origin] });

		if (!current()) {
			return;
		}

		const key = `${result.tabId}:${page.sessionId}`;
		const dismissed = await browser.storage.local.get(PAGE_OFFER_DISMISSED_STORAGE_KEY);

		if (dismissed[PAGE_OFFER_DISMISSED_STORAGE_KEY] !== true) {
			await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + key]: true });
		}

		if (!current()) {
			await browser.storage.session.remove(PAGE_CARD_STORAGE_KEY + key);
			return;
		}

		try {
			await browser.action.openPopup({ windowId: focused.id });
		} catch {
			await browser.storage.session.remove(PAGE_CARD_STORAGE_KEY + key);
		}
	};

	const checkAutomatic = () => {
		requested = true;
		if (!checking) {
			checking = (async () => {
				while (requested && !stopped) {
					requested = false;
					await automatic().catch(() => undefined);
				}
			})().finally(() => {
				checking = null;
			});
		}

		return checking;
	};

	const onActivated = () => {
		void checkAutomatic();
	};
	const onFocused = () => {
		void checkAutomatic();
	};

	return {
		register: (router) => {
			router.registerHandler('translation.page.controlState', readState);
			router.registerHandler('translation.page.control', control);
		},
		checkAutomatic,
		start: () => {
			stopped = false;
			browser.tabs.onActivated.addListener(onActivated);
			browser.windows.onFocusChanged.addListener(onFocused);
		},
		stop: () => {
			stopped = true;
			generation += 1;
			requested = false;
			browser.tabs.onActivated.removeListener(onActivated);
			browser.windows.onFocusChanged.removeListener(onFocused);
		},
	};
}
