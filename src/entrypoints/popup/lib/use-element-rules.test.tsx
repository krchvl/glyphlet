// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ElementRuleEntry } from '@/shared/messaging';
import { ELEMENT_RULES_STORAGE_KEY } from '@/shared/site-element-rules';

import { useElementRules } from './use-element-rules';

type Backend = Parameters<typeof useElementRules>[0];

function rule(overrides: Partial<ElementRuleEntry> = {}): ElementRuleEntry {
	return {
		id: 'rule-1',
		selector: '#comments',
		label: 'Comments · div',
		enabled: true,
		createdAt: 1,
		...overrides,
	};
}

function createBackend(initial: ElementRuleEntry[] = []) {
	const state = { rules: initial };

	const backend: Backend = {
		getElementRules: vi.fn(async (origin: string) => ({ origin, rules: state.rules })),
		toggleElementRule: vi.fn(async (origin: string, id: string, enabled: boolean) => {
			state.rules = state.rules.map((entry) => (entry.id === id ? { ...entry, enabled } : entry));

			return { origin, rules: state.rules };
		}),
		removeElementRule: vi.fn(async (origin: string, id: string) => {
			state.rules = state.rules.filter((entry) => entry.id !== id);

			return { origin, rules: state.rules };
		}),
		startElementPicker: vi.fn(async () => ({ started: true })),
		previewElementRule: vi.fn(async () => ({ previewing: true })),
	};

	return { backend, state };
}

beforeEach(() => {
	fakeBrowser.reset();
});

afterEach(() => {
	cleanup();
});

describe('useElementRules', () => {
	it('loads the rules of the given origin and reloads when storage changes', async () => {
		const { backend, state } = createBackend([rule()]);
		const { result } = renderHook(() => useElementRules(backend, 'https://site.example'));

		await waitFor(() => expect(result.current.rules).toHaveLength(1));

		state.rules = [rule(), rule({ id: 'rule-2', selector: '#ads' })];

		await act(async () => {
			await fakeBrowser.storage.local.set({ [ELEMENT_RULES_STORAGE_KEY]: {} });
		});

		await waitFor(() => expect(result.current.rules).toHaveLength(2));
	});

	it('toggles and removes through the backend and follows its answer', async () => {
		const { backend } = createBackend([rule()]);
		const { result } = renderHook(() => useElementRules(backend, 'https://site.example'));

		await waitFor(() => expect(result.current.rules).toHaveLength(1));

		await act(async () => {
			await result.current.setEnabled('rule-1', false);
		});

		expect(result.current.rules[0]?.enabled).toBe(false);
		expect(backend.toggleElementRule).toHaveBeenCalledWith('https://site.example', 'rule-1', false);

		await act(async () => {
			await result.current.remove('rule-1');
		});

		expect(result.current.rules).toEqual([]);
	});

	it('reports a failed save without dropping the list', async () => {
		const { backend } = createBackend([rule()]);

		backend.removeElementRule = vi.fn(async () => {
			throw new Error('nope');
		});

		const { result } = renderHook(() => useElementRules(backend, 'https://site.example'));

		await waitFor(() => expect(result.current.rules).toHaveLength(1));

		await act(async () => {
			await result.current.remove('rule-1');
		});

		expect(result.current.error).toBe('Couldn’t save this excluded element. Try again.');
		expect(result.current.rules).toHaveLength(1);
	});

	it('starts the picker for the current document session', async () => {
		const { backend } = createBackend();
		const { result } = renderHook(() => useElementRules(backend, 'https://site.example'));

		let started = false;

		await act(async () => {
			started = await result.current.startPicker(7, 'session-1');
		});

		expect(started).toBe(true);
		expect(backend.startElementPicker).toHaveBeenCalledWith(7, 'session-1');
	});

	it('shows an empty list when no page is available', async () => {
		const { backend } = createBackend([rule()]);
		const { result } = renderHook(() => useElementRules(backend, null));

		expect(result.current.rules).toEqual([]);
		expect(backend.getElementRules).not.toHaveBeenCalled();
	});
});
