import { isPageUrl } from '@/shared/page-access';
import type { DocumentSessionRegistry } from './document-session-registry';
import type { ContentScriptInjector } from '../inject-content-scripts';

type TabInfo = {
	id?: number;
	url?: string;
	status?: string;
};

type TabsUpdatedListener = (tabId: number, changeInfo: { status?: string }, tab: TabInfo) => void;

type TabRemovedListener = (tabId: number) => void;

export type TabsApi = {
	query: (query: Record<string, never>) => Promise<TabInfo[]>;
	onUpdated: {
		addListener: (listener: TabsUpdatedListener) => void;
		removeListener: (listener: TabsUpdatedListener) => void;
	};
	onRemoved: {
		addListener: (listener: TabRemovedListener) => void;
		removeListener: (listener: TabRemovedListener) => void;
	};
};

export type PermissionsLifecycleApi = {
	onAdded: {
		addListener: (listener: () => void) => void;
		removeListener: (listener: () => void) => void;
	};
	onRemoved: {
		addListener: (listener: () => void) => void;
		removeListener: (listener: () => void) => void;
	};
};

export type PageRuntimeLifecycle = {
	start: () => void;
	stop: () => void;
	syncOpenTabs: () => Promise<number>;
	teardownOpenTabs: () => Promise<void>;
};

export function createPageRuntimeLifecycle(deps: {
	injectPageRuntime: ContentScriptInjector;
	hasPageAccess: () => Promise<boolean>;
	sessions: DocumentSessionRegistry;
	sendTeardown: (tabId: number) => Promise<{ disposed: boolean } | void>;
	onReady?: () => Promise<void>;
	tabs?: TabsApi;
	permissions?: PermissionsLifecycleApi;
	onTabRemoved?: (tabId: number) => void;
}): PageRuntimeLifecycle {
	const tabs = deps.tabs ?? (browser.tabs as unknown as TabsApi);
	const permissions =
		deps.permissions ?? (browser as { permissions?: PermissionsLifecycleApi }).permissions ?? null;
	let started = false;
	let permissionListenersAttached = false;

	const syncOpenTabs = async (): Promise<number> => {
		if (!(await deps.hasPageAccess())) {
			return 0;
		}

		let openTabs: TabInfo[];

		try {
			openTabs = await tabs.query({});
		} catch {
			return 0;
		}

		let injected = 0;

		for (const tab of openTabs) {
			if (tab.id === undefined || !isPageUrl(tab.url)) {
				continue;
			}

			// Injecting into a still-loading document would land in content that
			// is about to be replaced; the completed navigation injects instead.
			if (tab.status !== undefined && tab.status !== 'complete') {
				continue;
			}

			try {
				await deps.injectPageRuntime(tab.id);
				injected += 1;
				void deps.onReady?.();
			} catch {
				// Restricted or discarded tabs cannot be injected; they are skipped.
			}
		}

		return injected;
	};

	const teardownOpenTabs = async (): Promise<void> => {
		let openTabs: TabInfo[];

		try {
			openTabs = await tabs.query({});
		} catch {
			openTabs = [];
		}

		for (const tab of openTabs) {
			if (tab.id === undefined || !isPageUrl(tab.url)) {
				continue;
			}

			try {
				const result = await deps.sendTeardown(tab.id);
				if (result?.disposed === false) {
					continue;
				}
			} catch {
				// The runtime may already be gone or inaccessible.
			}

			await deps.sessions.clearTab(tab.id);
		}
	};

	const onUpdated: TabsUpdatedListener = (tabId, changeInfo, tab) => {
		if (changeInfo.status === 'loading') {
			void deps.sessions.clearTab(tabId);

			return;
		}

		if (changeInfo.status !== 'complete' || !isPageUrl(tab.url)) {
			return;
		}

		void (async () => {
			if (!(await deps.hasPageAccess())) {
				return;
			}

			await deps.injectPageRuntime(tabId).catch(() => undefined);
			await deps.onReady?.();
		})();
	};

	const onRemoved: TabRemovedListener = (tabId) => {
		deps.onTabRemoved?.(tabId);
		void deps.sessions.clearTab(tabId);
	};

	const onPermissionsAdded = () => {
		void syncOpenTabs().catch(() => undefined);
	};

	const onPermissionsRemoved = () => {
		void teardownOpenTabs().catch(() => undefined);
	};

	const start = (): void => {
		if (started) {
			return;
		}

		started = true;

		tabs.onUpdated.addListener(onUpdated);
		tabs.onRemoved.addListener(onRemoved);

		if (permissions?.onAdded !== undefined && permissions.onRemoved !== undefined) {
			try {
				permissions.onAdded.addListener(onPermissionsAdded);
				permissions.onRemoved.addListener(onPermissionsRemoved);
				permissionListenersAttached = true;
			} catch {
				permissionListenersAttached = false;
			}
		}

		// Tabs whose navigation completed before the background started never
		// fire tabs.onUpdated again, and an already-granted permission produces
		// no permissions.onAdded event; the open tabs are synchronized here.
		void syncOpenTabs().catch(() => undefined);
	};

	const stop = (): void => {
		if (!started) {
			return;
		}

		started = false;

		tabs.onUpdated.removeListener(onUpdated);
		tabs.onRemoved.removeListener(onRemoved);

		if (
			permissionListenersAttached &&
			permissions?.onAdded !== undefined &&
			permissions.onRemoved !== undefined
		) {
			try {
				permissions.onAdded.removeListener(onPermissionsAdded);
				permissions.onRemoved.removeListener(onPermissionsRemoved);
			} catch {
				// The test implementation may not expose removable listeners.
			}

			permissionListenersAttached = false;
		}
	};

	return { start, stop, syncOpenTabs, teardownOpenTabs };
}
