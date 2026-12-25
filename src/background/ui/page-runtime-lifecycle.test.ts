import { describe, expect, it, vi } from 'vitest';

import type { DocumentSessionRegistry } from './document-session-registry';
import { createPageRuntimeLifecycle } from './page-runtime-lifecycle';
import type {
	NavigationLifecycleApi,
	PermissionsLifecycleApi,
	TabsApi,
} from './page-runtime-lifecycle';

function createDeferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((resolvePromise) => {
		resolve = resolvePromise;
	});

	return { promise, resolve };
}

function flushAsync(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function createTabs(tabs: Array<{ id?: number; url?: string; status?: string }>) {
	const updated = {
		addListener: vi.fn(),
		removeListener: vi.fn(),
	};
	const removed = {
		addListener: vi.fn(),
		removeListener: vi.fn(),
	};

	const api: TabsApi = {
		query: vi.fn(async () => tabs),
		onUpdated: updated,
		onRemoved: removed,
	};

	return { api, updated, removed };
}

function createPermissions() {
	const added = { addListener: vi.fn(), removeListener: vi.fn() };
	const removed = { addListener: vi.fn(), removeListener: vi.fn() };
	const api: PermissionsLifecycleApi = { onAdded: added, onRemoved: removed };

	return { api, added, removed };
}

function createSessions(): DocumentSessionRegistry {
	return {
		ready: vi.fn(async () => undefined),
		register: vi.fn(async () => undefined),
		check: vi.fn(async () => 'ok' as const),
		get: vi.fn(async () => undefined),
		clearFrame: vi.fn(async () => undefined),
		clearTab: vi.fn(async () => undefined),
		clearAll: vi.fn(async () => undefined),
	};
}

function createHarness(options: {
	pageAccess: boolean;
	tabs: Array<{ id?: number; url?: string; status?: string }>;
}) {
	const tabs = createTabs(options.tabs);
	const permissions = createPermissions();
	const sessions = createSessions();
	const committed = { addListener: vi.fn(), removeListener: vi.fn() };
	const navigation: NavigationLifecycleApi = { onCommitted: committed };
	const injectPageRuntime = vi.fn(async () => undefined);
	const sendTeardown = vi.fn(async () => undefined);
	const hasPageAccess = vi.fn(async () => options.pageAccess);
	const onReady = vi.fn(async () => undefined);

	const lifecycle = createPageRuntimeLifecycle({
		injectPageRuntime,
		hasPageAccess,
		sessions,
		sendTeardown,
		onReady,
		tabs: tabs.api,
		permissions: permissions.api,
		navigation,
	});

	return {
		lifecycle,
		tabs,
		permissions,
		committed,
		sessions,
		injectPageRuntime,
		sendTeardown,
		hasPageAccess,
		onReady,
	};
}

describe('createPageRuntimeLifecycle', () => {
	it('injects the nonvisual runtime on completed page navigations', async () => {
		const { lifecycle, tabs, injectPageRuntime } = createHarness({
			pageAccess: true,
			tabs: [],
		});

		lifecycle.start();
		const listener = tabs.updated.addListener.mock.calls[0]![0] as (
			tabId: number,
			changeInfo: { status?: string },
			tab: { url?: string },
		) => void;

		listener(7, { status: 'complete' }, { url: 'https://example.com/article' });

		await vi.waitFor(() => {
			expect(injectPageRuntime).toHaveBeenCalledWith(7);
		});
	});

	it('does not inject without full page access or on non-page URLs', async () => {
		const denied = createHarness({ pageAccess: false, tabs: [] });

		denied.lifecycle.start();
		const deniedListener = denied.tabs.updated.addListener.mock.calls[0]![0] as (
			tabId: number,
			changeInfo: { status?: string },
			tab: { url?: string },
		) => void;

		deniedListener(7, { status: 'complete' }, { url: 'https://example.com' });
		await Promise.resolve();
		expect(denied.injectPageRuntime).not.toHaveBeenCalled();

		const allowed = createHarness({ pageAccess: true, tabs: [] });

		allowed.lifecycle.start();
		const allowedListener = allowed.tabs.updated.addListener.mock.calls[0]![0] as (
			tabId: number,
			changeInfo: { status?: string },
			tab: { url?: string },
		) => void;

		allowedListener(8, { status: 'complete' }, { url: 'chrome://extensions' });
		await Promise.resolve();
		expect(allowed.injectPageRuntime).not.toHaveBeenCalled();
	});

	it('clears the document session when a new document commits', async () => {
		const { lifecycle, committed, sessions } = createHarness({ pageAccess: true, tabs: [] });

		lifecycle.start();
		const listener = committed.addListener.mock.calls[0]![0] as (event: {
			tabId: number;
			frameId: number;
			documentId?: string;
		}) => void;

		listener({ tabId: 7, frameId: 0, documentId: 'replacement-document' });

		await vi.waitFor(() => {
			expect(sessions.clearTab).toHaveBeenCalledWith(7);
		});
	});

	it('keeps the document session across a same-document navigation commit', async () => {
		const { lifecycle, committed, sessions } = createHarness({ pageAccess: true, tabs: [] });
		vi.mocked(sessions.get).mockResolvedValue({
			sessionId: 'document',
			documentId: 'current-document',
		});

		lifecycle.start();
		const listener = committed.addListener.mock.calls[0]![0] as (event: {
			tabId: number;
			frameId: number;
			documentId?: string;
		}) => void;

		listener({ tabId: 7, frameId: 0, documentId: 'current-document' });
		listener({ tabId: 7, frameId: 1, documentId: 'child-document' });

		await flushAsync();

		expect(sessions.clearTab).not.toHaveBeenCalled();
	});

	it('ignores loading updates so in-page navigations keep their session', async () => {
		const { lifecycle, tabs, sessions } = createHarness({ pageAccess: true, tabs: [] });

		lifecycle.start();
		const listener = tabs.updated.addListener.mock.calls[0]![0] as (
			tabId: number,
			changeInfo: { status?: string; url?: string },
			tab: { url?: string },
		) => void;

		listener(7, { status: 'loading', url: 'https://example.com/second' }, {});

		await flushAsync();

		expect(sessions.clearTab).not.toHaveBeenCalled();
	});

	it('syncs and tears down open page tabs on permission changes', async () => {
		const { lifecycle, permissions, sessions, injectPageRuntime, sendTeardown, hasPageAccess } =
			createHarness({
				pageAccess: true,
				tabs: [
					{ id: 1, url: 'https://one.example' },
					{ id: 2, url: 'chrome://settings' },
					{ id: 3, url: 'http://two.example' },
				],
			});

		lifecycle.start();

		// The startup synchronization already injected the open page tabs.
		await vi.waitFor(() => {
			expect(injectPageRuntime.mock.calls).toEqual([[1], [3]]);
		});

		injectPageRuntime.mockClear();

		const onAdded = permissions.added.addListener.mock.calls[0]![0] as () => void;
		onAdded();
		await vi.waitFor(() => {
			expect(injectPageRuntime).toHaveBeenCalledTimes(2);
		});

		const onRemoved = permissions.removed.addListener.mock.calls[0]![0] as () => void;
		hasPageAccess.mockResolvedValue(false);
		onRemoved();

		await vi.waitFor(() => {
			expect(sendTeardown).toHaveBeenCalledWith(1);
			expect(sendTeardown).toHaveBeenCalledWith(3);
			expect(sessions.clearTab).toHaveBeenCalledWith(1);
			expect(sessions.clearTab).toHaveBeenCalledWith(3);
		});
	});

	it('keeps page runtimes when an unrelated permission is removed', async () => {
		const { lifecycle, permissions, sessions, injectPageRuntime, sendTeardown } = createHarness({
			pageAccess: true,
			tabs: [{ id: 1, url: 'https://one.example' }],
		});

		lifecycle.start();
		await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledTimes(1));

		const onRemoved = permissions.removed.addListener.mock.calls[0]![0] as () => void;
		onRemoved();
		await flushAsync();

		expect(sendTeardown).not.toHaveBeenCalled();
		expect(sessions.clearTab).not.toHaveBeenCalled();
	});

	it('ignores a permission revocation whose tab lookup finishes after access is granted again', async () => {
		const {
			lifecycle,
			tabs,
			permissions,
			sessions,
			injectPageRuntime,
			sendTeardown,
			hasPageAccess,
		} = createHarness({
			pageAccess: false,
			tabs: [{ id: 1, url: 'https://one.example' }],
		});
		const pendingTabs = createDeferred<Awaited<ReturnType<TabsApi['query']>>>();
		vi.mocked(tabs.api.query).mockReturnValueOnce(pendingTabs.promise);

		lifecycle.start();
		await flushAsync();
		const onRemoved = permissions.removed.addListener.mock.calls[0]![0] as () => void;
		onRemoved();
		await vi.waitFor(() => expect(tabs.api.query).toHaveBeenCalledTimes(1));

		hasPageAccess.mockResolvedValue(true);
		const onAdded = permissions.added.addListener.mock.calls[0]![0] as () => void;
		onAdded();
		await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledExactlyOnceWith(1));

		pendingTabs.resolve([{ id: 1, url: 'https://one.example' }]);
		await flushAsync();

		expect(sendTeardown).not.toHaveBeenCalled();
		expect(sessions.clearTab).not.toHaveBeenCalled();
	});

	it('keeps replacement sessions when an earlier teardown finishes after a new grant', async () => {
		const {
			lifecycle,
			tabs,
			permissions,
			sessions,
			injectPageRuntime,
			sendTeardown,
			hasPageAccess,
		} = createHarness({
			pageAccess: false,
			tabs: [
				{ id: 1, url: 'https://one.example' },
				{ id: 2, url: 'https://two.example' },
			],
		});
		const pendingTeardown = createDeferred<undefined>();
		sendTeardown.mockReturnValueOnce(pendingTeardown.promise);

		lifecycle.start();
		await flushAsync();
		const onRemoved = permissions.removed.addListener.mock.calls[0]![0] as () => void;
		onRemoved();
		await vi.waitFor(() => expect(sendTeardown).toHaveBeenCalledExactlyOnceWith(1));

		hasPageAccess.mockResolvedValue(true);
		const onAdded = permissions.added.addListener.mock.calls[0]![0] as () => void;
		onAdded();
		await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledTimes(2));
		expect(tabs.api.query).toHaveBeenCalledTimes(2);

		pendingTeardown.resolve(undefined);
		await flushAsync();

		expect(sendTeardown).toHaveBeenCalledExactlyOnceWith(1);
		expect(sessions.clearTab).not.toHaveBeenCalled();
	});

	it('ignores an earlier permission verdict that resolves after a newer grant', async () => {
		const { lifecycle, permissions, injectPageRuntime, sendTeardown, hasPageAccess } =
			createHarness({
				pageAccess: false,
				tabs: [{ id: 1, url: 'https://one.example' }],
			});

		lifecycle.start();
		await flushAsync();
		const pendingAccess = createDeferred<boolean>();
		hasPageAccess.mockReturnValueOnce(pendingAccess.promise);
		const onRemoved = permissions.removed.addListener.mock.calls[0]![0] as () => void;
		onRemoved();

		hasPageAccess.mockResolvedValue(true);
		const onAdded = permissions.added.addListener.mock.calls[0]![0] as () => void;
		onAdded();
		await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledExactlyOnceWith(1));

		pendingAccess.resolve(false);
		await flushAsync();

		expect(sendTeardown).not.toHaveBeenCalled();
	});

	it('synchronizes already-open completed tabs at start', async () => {
		const { lifecycle, injectPageRuntime } = createHarness({
			pageAccess: true,
			tabs: [
				{ id: 1, url: 'https://one.example/article', status: 'complete' },
				{ id: 2, url: 'https://two.example/loading', status: 'loading' },
				{ id: 3, url: 'chrome://extensions', status: 'complete' },
				{ id: 4, url: 'http://three.example' },
			],
		});

		lifecycle.start();

		await vi.waitFor(() => {
			expect(injectPageRuntime.mock.calls).toEqual([[1], [4]]);
		});
	});

	it('does not inject into open tabs at start without page access', async () => {
		const { lifecycle, injectPageRuntime } = createHarness({
			pageAccess: false,
			tabs: [{ id: 1, url: 'https://one.example', status: 'complete' }],
		});

		lifecycle.start();

		await Promise.resolve();
		await Promise.resolve();
		expect(injectPageRuntime).not.toHaveBeenCalled();
	});

	it('does not continue startup after stop while checking page access', async () => {
		const { lifecycle, tabs, injectPageRuntime, hasPageAccess } = createHarness({
			pageAccess: true,
			tabs: [{ id: 1, url: 'https://one.example' }],
		});
		const pendingAccess = createDeferred<boolean>();
		hasPageAccess.mockReturnValueOnce(pendingAccess.promise);

		lifecycle.start();
		lifecycle.stop();
		pendingAccess.resolve(true);
		await flushAsync();

		expect(tabs.api.query).not.toHaveBeenCalled();
		expect(injectPageRuntime).not.toHaveBeenCalled();
	});

	it.each([false, true])(
		'ignores startup tab lookup from a stopped generation (restart: %s)',
		async (restart) => {
			const { lifecycle, tabs, injectPageRuntime } = createHarness({
				pageAccess: true,
				tabs: [{ id: 2, url: 'https://two.example' }],
			});
			const pendingTabs = createDeferred<Awaited<ReturnType<TabsApi['query']>>>();
			vi.mocked(tabs.api.query).mockReturnValueOnce(pendingTabs.promise);

			lifecycle.start();
			await vi.waitFor(() => expect(tabs.api.query).toHaveBeenCalledTimes(1));
			lifecycle.stop();

			if (restart) {
				lifecycle.start();
				await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledExactlyOnceWith(2));
			}

			pendingTabs.resolve([{ id: 1, url: 'https://one.example' }]);
			await flushAsync();

			expect(injectPageRuntime.mock.calls).toEqual(restart ? [[2]] : []);
		},
	);

	it('stops an old synchronization between tabs and skips its readiness callback', async () => {
		const { lifecycle, injectPageRuntime, onReady } = createHarness({
			pageAccess: true,
			tabs: [
				{ id: 1, url: 'https://one.example' },
				{ id: 2, url: 'https://two.example' },
			],
		});
		const pendingInjection = createDeferred<undefined>();
		injectPageRuntime.mockReturnValueOnce(pendingInjection.promise);

		lifecycle.start();
		await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledExactlyOnceWith(1));
		lifecycle.stop();
		pendingInjection.resolve(undefined);
		await flushAsync();

		expect(injectPageRuntime).toHaveBeenCalledExactlyOnceWith(1);
		expect(onReady).not.toHaveBeenCalled();
	});

	it('ignores a completed navigation whose permission check finishes after restart', async () => {
		const { lifecycle, tabs, hasPageAccess, injectPageRuntime, onReady } = createHarness({
			pageAccess: true,
			tabs: [],
		});

		lifecycle.start();
		await flushAsync();
		const pendingAccess = createDeferred<boolean>();
		hasPageAccess.mockReturnValueOnce(pendingAccess.promise);
		const listener = tabs.updated.addListener.mock.calls[0]![0] as (
			tabId: number,
			changeInfo: { status?: string },
			tab: { url?: string },
		) => void;
		listener(1, { status: 'complete' }, { url: 'https://one.example' });
		lifecycle.stop();
		lifecycle.start();
		pendingAccess.resolve(true);
		await flushAsync();

		expect(injectPageRuntime).not.toHaveBeenCalled();
		expect(onReady).not.toHaveBeenCalled();
	});

	it('allows explicit synchronization and teardown without starting listeners', async () => {
		const { lifecycle, tabs, sessions, injectPageRuntime, sendTeardown } = createHarness({
			pageAccess: true,
			tabs: [{ id: 1, url: 'https://one.example' }],
		});

		await expect(lifecycle.syncOpenTabs()).resolves.toBe(1);
		await lifecycle.teardownOpenTabs();

		expect(injectPageRuntime).toHaveBeenCalledExactlyOnceWith(1);
		expect(sendTeardown).toHaveBeenCalledExactlyOnceWith(1);
		expect(sessions.clearTab).toHaveBeenCalledExactlyOnceWith(1);
		expect(tabs.updated.addListener).not.toHaveBeenCalled();
	});

	it('contains readiness failures during synchronization and navigation', async () => {
		const { lifecycle, tabs, onReady, injectPageRuntime } = createHarness({
			pageAccess: true,
			tabs: [{ id: 1, url: 'https://one.example' }],
		});
		onReady.mockRejectedValue(new Error('Readiness check failed.'));

		await expect(lifecycle.syncOpenTabs()).resolves.toBe(1);
		await flushAsync();
		vi.mocked(tabs.api.query).mockResolvedValue([]);
		lifecycle.start();
		await flushAsync();
		const listener = tabs.updated.addListener.mock.calls[0]![0] as (
			tabId: number,
			changeInfo: { status?: string },
			tab: { url?: string },
		) => void;
		listener(2, { status: 'complete' }, { url: 'https://two.example' });
		await flushAsync();

		expect(injectPageRuntime.mock.calls).toEqual([[1], [2]]);
		expect(onReady).toHaveBeenCalledTimes(2);
	});

	it('re-syncs open tabs when started again after stop', async () => {
		const { lifecycle, injectPageRuntime } = createHarness({
			pageAccess: true,
			tabs: [{ id: 1, url: 'https://one.example', status: 'complete' }],
		});

		lifecycle.start();
		await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledTimes(1));

		lifecycle.stop();
		lifecycle.start();

		await vi.waitFor(() => expect(injectPageRuntime).toHaveBeenCalledTimes(2));
	});

	it('removes its listeners on stop', () => {
		const { lifecycle, tabs, permissions } = createHarness({ pageAccess: true, tabs: [] });

		lifecycle.start();
		lifecycle.stop();

		expect(tabs.updated.removeListener).toHaveBeenCalledTimes(1);
		expect(tabs.removed.removeListener).toHaveBeenCalledTimes(1);
		expect(permissions.added.removeListener).toHaveBeenCalledTimes(1);
		expect(permissions.removed.removeListener).toHaveBeenCalledTimes(1);
	});
});
