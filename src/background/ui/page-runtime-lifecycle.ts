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
	let generation = 0;

	const syncOpenTabs = async (): Promise<number> => {
		const expectedGeneration = generation;
		const current = () => expectedGeneration === generation;

		if (!(await deps.hasPageAccess()) || !current()) {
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
			if (!current()) {
				return injected;
			}

			if (tab.id === undefined || !isPageUrl(tab.url)) {
				continue;
			}

			// Injecting into a still-loading document would land in content that
			// is about to be replaced; the completed navigation injects instead.
			if (tab.status !== undefined && tab.status !== 'complete') {
				continue;
			}

			if (!(await deps.hasPageAccess()) || !current()) {
				return injected;
			}

			try {
				await deps.injectPageRuntime(tab.id);
				injected += 1;

				if (!current()) {
					return injected;
				}

				void deps.onReady?.().catch(() => undefined);
			} catch {
				// Restricted or discarded tabs cannot be injected; they are skipped.
			}
		}

		return injected;
	};

	const teardownTabs = async (requiresRevokedAccess: boolean): Promise<void> => {
		const expectedGeneration = generation;
		const current = () => expectedGeneration === generation;
		let openTabs: TabInfo[];

		try {
			openTabs = await tabs.query({});
		} catch {
			openTabs = [];
		}

		for (const tab of openTabs) {
			if (!current()) {
				return;
			}

			if (tab.id === undefined || !isPageUrl(tab.url)) {
				continue;
			}

			if (requiresRevokedAccess && ((await deps.hasPageAccess()) || !current())) {
				return;
			}

			try {
				const result = await deps.sendTeardown(tab.id);
				if (result?.disposed === false) {
					continue;
				}
			} catch {
				// The runtime may already be gone or inaccessible.
			}

			if (!current()) {
				return;
			}

			if (requiresRevokedAccess && ((await deps.hasPageAccess()) || !current())) {
				return;
			}

			await deps.sessions.clearTab(tab.id);
		}
	};

	const teardownOpenTabs = (): Promise<void> => teardownTabs(false);

	const onUpdated: TabsUpdatedListener = (tabId, changeInfo, tab) => {
		if (!started) {
			return;
		}

		if (changeInfo.status === 'loading') {
			void deps.sessions.clearTab(tabId);

			return;
		}

		if (changeInfo.status !== 'complete' || !isPageUrl(tab.url)) {
			return;
		}

		const expectedGeneration = generation;
		const current = () => expectedGeneration === generation;

		void (async () => {
			if (!(await deps.hasPageAccess()) || !current()) {
				return;
			}

			await deps.injectPageRuntime(tabId).catch(() => undefined);

			if (!current()) {
				return;
			}

			await deps.onReady?.();
		})().catch(() => undefined);
	};

	const onRemoved: TabRemovedListener = (tabId) => {
		deps.onTabRemoved?.(tabId);
		void deps.sessions.clearTab(tabId);
	};

	const onPermissionsChanged = () => {
		if (!started) {
			return;
		}

		generation += 1;
		const expectedGeneration = generation;

		void (async () => {
			const hasPageAccess = await deps.hasPageAccess();

			if (generation !== expectedGeneration) {
				return;
			}

			if (hasPageAccess) {
				await syncOpenTabs();

				return;
			}

			await teardownTabs(true);
		})().catch(() => undefined);
	};

	const start = (): void => {
		if (started) {
			return;
		}

		started = true;
		generation += 1;

		tabs.onUpdated.addListener(onUpdated);
		tabs.onRemoved.addListener(onRemoved);

		if (permissions?.onAdded !== undefined && permissions.onRemoved !== undefined) {
			try {
				permissions.onAdded.addListener(onPermissionsChanged);
				permissions.onRemoved.addListener(onPermissionsChanged);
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
		generation += 1;

		tabs.onUpdated.removeListener(onUpdated);
		tabs.onRemoved.removeListener(onRemoved);

		if (
			permissionListenersAttached &&
			permissions?.onAdded !== undefined &&
			permissions.onRemoved !== undefined
		) {
			try {
				permissions.onAdded.removeListener(onPermissionsChanged);
				permissions.onRemoved.removeListener(onPermissionsChanged);
			} catch {
				// The test implementation may not expose removable listeners.
			}

			permissionListenersAttached = false;
		}
	};

	return { start, stop, syncOpenTabs, teardownOpenTabs };
}
