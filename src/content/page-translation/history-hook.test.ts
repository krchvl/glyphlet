// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
	DEFAULT_HOOK_TEARDOWN_EVENT_NAME,
	DEFAULT_URL_CHANGE_EVENT_NAME,
} from './controller/mutation-handler';
import { installHistoryHook, uninstallHistoryHook } from './history-hook';
import type { HistoryStateMethod } from './history-hook';

type HistoryMethodName = 'pushState' | 'replaceState';

function originals(): Record<HistoryMethodName, HistoryStateMethod> {
	return {
		pushState: vi.fn(),
		replaceState: vi.fn(),
	} as unknown as Record<HistoryMethodName, HistoryStateMethod>;
}

function installWith(original: Record<HistoryMethodName, HistoryStateMethod>): void {
	history.pushState = original.pushState;
	history.replaceState = original.replaceState;
	installHistoryHook();
}

function dispatchHookTeardown(): void {
	document.dispatchEvent(new CustomEvent(DEFAULT_HOOK_TEARDOWN_EVENT_NAME));
}

function urlChangeCount(): number {
	let count = 0;
	const listener = (): void => {
		count += 1;
	};
	document.addEventListener(DEFAULT_URL_CHANGE_EVENT_NAME, listener);
	try {
		history.pushState({}, '', '/url');
	} finally {
		document.removeEventListener(DEFAULT_URL_CHANGE_EVENT_NAME, listener);
	}
	return count;
}

afterEach(() => {
	uninstallHistoryHook();
	vi.restoreAllMocks();
});

describe('history hook', () => {
	it('wraps both history methods and signals url changes', () => {
		const original = originals();
		installWith(original);

		expect(history.pushState).not.toBe(original.pushState);
		expect(history.replaceState).not.toBe(original.replaceState);
		expect(urlChangeCount()).toBe(1);
	});

	it('restores the original methods on the teardown event', () => {
		const original = originals();
		installWith(original);

		dispatchHookTeardown();

		expect(history.pushState).toBe(original.pushState);
		expect(history.replaceState).toBe(original.replaceState);
		expect(urlChangeCount()).toBe(0);
	});

	it('clears the installed flag so a later install wraps again', () => {
		const original = originals();
		installWith(original);

		dispatchHookTeardown();
		installWith({ pushState: vi.fn(), replaceState: vi.fn() } as never);

		expect(urlChangeCount()).toBe(1);
		expect(history.pushState).not.toBe(original.pushState);
	});

	it('leaves a page-replaced method alone and restores only the untouched one', () => {
		const original = originals();
		installWith(original);

		const pageReplacement = vi.fn() as unknown as HistoryStateMethod;
		history.pushState = pageReplacement;

		dispatchHookTeardown();

		expect(history.pushState).toBe(pageReplacement);
		expect(history.replaceState).toBe(original.replaceState);
	});

	it('treats an uninstall without an install as a no-op', () => {
		const before = history.pushState;

		uninstallHistoryHook();
		dispatchHookTeardown();

		expect(history.pushState).toBe(before);
	});

	it('does not wrap twice on repeated installs', () => {
		const original = originals();
		installWith(original);
		const firstWrapper = history.pushState;

		installHistoryHook();

		expect(history.pushState).toBe(firstWrapper);
	});
});
