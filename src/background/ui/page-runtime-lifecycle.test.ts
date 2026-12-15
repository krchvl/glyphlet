import { describe, expect, it, vi } from 'vitest';

import type { DocumentSessionRegistry } from './document-session-registry';
import { createPageRuntimeLifecycle } from './page-runtime-lifecycle';
import type { PermissionsLifecycleApi, TabsApi } from './page-runtime-lifecycle';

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
	const injectPageRuntime = vi.fn(async () => undefined);
	const sendTeardown = vi.fn(async () => undefined);

	const lifecycle = createPageRuntimeLifecycle({
		injectPageRuntime,
		hasPageAccess: async () => options.pageAccess,
		sessions,
		sendTeardown,
		tabs: tabs.api,
		permissions: permissions.api,
	});

	return { lifecycle, tabs, permissions, sessions, injectPageRuntime, sendTeardown };
}

describe('createPageRuntimeLifecycle', () => {
	it('injects the automatic runtime on completed page navigations', async () => {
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
			expect(injectPageRuntime).toHaveBeenCalledWith(7, 'automatic');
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

	it('clears the document session when a tab starts navigating', async () => {
		const { lifecycle, tabs, sessions } = createHarness({ pageAccess: true, tabs: [] });

		lifecycle.start();
		const listener = tabs.updated.addListener.mock.calls[0]![0] as (
			tabId: number,
			changeInfo: { status?: string },
			tab: { url?: string },
		) => void;

		listener(7, { status: 'loading' }, {});

		await vi.waitFor(() => {
			expect(sessions.clearTab).toHaveBeenCalledWith(7);
		});
	});

	it('syncs and tears down open page tabs on permission changes', async () => {
		const { lifecycle, permissions, sessions, injectPageRuntime, sendTeardown } = createHarness({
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
			expect(injectPageRuntime.mock.calls).toEqual([
				[1, 'automatic'],
				[3, 'automatic'],
			]);
		});

		injectPageRuntime.mockClear();

		const onAdded = permissions.added.addListener.mock.calls[0]![0] as () => void;
		onAdded();
		await vi.waitFor(() => {
			expect(injectPageRuntime).toHaveBeenCalledTimes(2);
		});

		const onRemoved = permissions.removed.addListener.mock.calls[0]![0] as () => void;
		onRemoved();

		await vi.waitFor(() => {
			expect(sendTeardown).toHaveBeenCalledWith(1);
			expect(sendTeardown).toHaveBeenCalledWith(3);
			expect(sessions.clearTab).toHaveBeenCalledWith(1);
			expect(sessions.clearTab).toHaveBeenCalledWith(3);
		});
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
			expect(injectPageRuntime.mock.calls).toEqual([
				[1, 'automatic'],
				[4, 'automatic'],
			]);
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
