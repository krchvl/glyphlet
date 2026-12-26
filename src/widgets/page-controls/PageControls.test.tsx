// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { PageControlStateResult } from '@/shared/messaging';
import { PAGE_CARD_STORAGE_KEY } from '@/shared/page-controls';
import { BANNER_PREFERENCES_STORAGE_KEYS } from '@/shared/banner-preferences';
import { usePageControls } from '@/entrypoints/popup/lib/use-page-controls';
import { useElementRules } from '@/entrypoints/popup/lib/use-element-rules';
import type { ElementRuleEntry } from '@/shared/messaging';
import { PopupHeader } from '@/widgets/popup-header';
import { PageControls } from './PageControls';

const pairs = [{ sourceLanguage: 'en', targetLanguage: 'es' }];
function state(): PageControlStateResult {
	return {
		tabId: 7,
		control: {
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
		},
	};
}
function ruleEntry(overrides: Partial<ElementRuleEntry> = {}): ElementRuleEntry {
	return {
		id: 'rule-1',
		selector: '#comments',
		label: 'Comments · div',
		enabled: true,
		createdAt: 1,
		...overrides,
	};
}

function harness(
	initial = state(),
	availablePairs = pairs,
	initialRules: ElementRuleEntry[] = [],
	withRules = true,
	onPickerStarted?: () => void,
) {
	let current = initial;
	let rules = initialRules;
	const backend = {
		getPageControl: vi.fn(async () => current),
		controlPage: vi.fn(async () => current),
		getElementRules: vi.fn(async (origin: string) => ({ origin, rules })),
		getElementRuleSites: vi.fn(async () => ({ sites: [] })),
		toggleElementRule: vi.fn(async (origin: string, id: string, enabled: boolean) => {
			rules = rules.map((entry) => (entry.id === id ? { ...entry, enabled } : entry));

			return { origin, rules };
		}),
		removeElementRule: vi.fn(async (origin: string, id: string) => {
			rules = rules.filter((entry) => entry.id !== id);

			return { origin, rules };
		}),
		startElementPicker: vi.fn(async () => ({ started: true })),
		previewElementRule: vi.fn(async () => ({ previewing: true })),
	};
	function App() {
		const page = usePageControls(backend);
		const elementRules = useElementRules(backend, page.control?.origin ?? null);

		return (
			<>
				<PopupHeader
					pageControlsOpen={page.expanded}
					onHidePageControls={() => page.toggle(false)}
				/>
				<PageControls
					page={page}
					pairs={availablePairs}
					elementRules={withRules ? elementRules : undefined}
					onPickerStarted={onPickerStarted}
				/>
				<textarea aria-label="Text to translate" defaultValue="Saved text" />
			</>
		);
	}
	const view = render(<App />);
	return {
		backend,
		view,
		change: (next: PageControlStateResult) => {
			current = next;
		},
	};
}
beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();

	class ResizeObserverStub {
		observe() {}
		unobserve() {}
		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
});

beforeEach(() => {
	fakeBrowser.reset();
});
afterEach(() => {
	cleanup();
});

describe('popup current-page screen', () => {
	it('starts in text mode manually, opens on demand and preserves the text input when dismissed', async () => {
		const initial = state();
		initial.control!.autoEligible = false;
		const { backend } = harness(initial);
		await screen.findByRole('button', { name: /Page translation/ });
		expect(screen.queryByRole('button', { name: 'Translate page' })).toBeNull();
		fireEvent.click(screen.getByRole('button', { name: /Page translation/ }));
		fireEvent.click(screen.getByRole('button', { name: 'Hide page controls' }));

		expect(screen.getByLabelText('Text to translate')).toHaveValue('Saved text');
		expect(backend.controlPage).not.toHaveBeenCalled();
		await waitFor(async () =>
			expect(
				(await browser.storage.session.get(PAGE_CARD_STORAGE_KEY + '7:document'))[
					PAGE_CARD_STORAGE_KEY + '7:document'
				],
			).toBe(false),
		);
	});

	it('opens the page screen for an automatic proposal and pins Translate to the displayed tab and document', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const { backend } = harness();
		fireEvent.click(await screen.findByRole('button', { name: 'Translate page' }));

		expect(backend.controlPage).toHaveBeenCalledWith({
			action: 'translate',
			expectedTabId: 7,
			sessionId: 'document',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
	});

	it('restores the page screen on reopening without issuing a translation command', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const first = harness();
		await screen.findByRole('button', { name: 'Translate page' });
		await waitFor(async () =>
			expect(
				(await browser.storage.session.get(PAGE_CARD_STORAGE_KEY + '7:document'))[
					PAGE_CARD_STORAGE_KEY + '7:document'
				],
			).toBe(true),
		);
		first.view.unmount();
		const second = harness();

		expect(await screen.findByRole('button', { name: 'Translate page' })).toBeVisible();
		expect(second.backend.controlPage).not.toHaveBeenCalled();
	});

	it('saves timed exclusions for the origin while retaining manual access', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		harness();
		const user = userEvent.setup();
		await user.click(await screen.findByRole('button', { name: 'Don’t suggest translation' }));
		await user.click(screen.getByRole('menuitem', { name: 'For 7 days' }));
		await waitFor(() =>
			expect(screen.getByLabelText('Don’t suggest translation')).toHaveTextContent(
				'Don’t suggest until',
			),
		);
		expect(screen.getByRole('button', { name: 'Hide page controls' })).toBeVisible();
		const stored = await browser.storage.local.get(BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes);
		expect(
			(stored[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes] as Record<string, number>)[
				'https://example.com'
			],
		).toBeGreaterThan(Date.now());
		expect(screen.getByRole('button', { name: 'Translate page' })).toBeEnabled();
	});

	it('allows suggestions again by removing site and current-language exclusions', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		await browser.storage.local.set({
			[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes]: {
				'https://example.com': null,
				'https://other.com': null,
			},
			[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages]: ['en', 'fr'],
		});
		harness();
		const user = userEvent.setup();
		const trigger = await screen.findByRole('button', { name: 'Don’t suggest translation' });
		await waitFor(() => expect(trigger).toHaveTextContent('Never for English'));
		await user.click(trigger);
		await user.click(screen.getByRole('menuitem', { name: 'Allow suggestions' }));
		await waitFor(() => expect(trigger).toHaveTextContent('Don’t suggest for this site…'));

		expect(
			await browser.storage.local.get([
				BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes,
				BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages,
			]),
		).toEqual({
			[BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes]: { 'https://other.com': null },
			[BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages]: ['fr'],
		});
		expect(screen.getByRole('button', { name: 'Hide page controls' })).toBeVisible();
	});

	it('dismisses the exclusions menu with Escape before hiding page controls', async () => {
		const user = userEvent.setup();
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		harness();
		const trigger = await screen.findByRole('button', { name: 'Don’t suggest translation' });
		await user.click(trigger);
		expect(screen.getAllByRole('menuitem')).toHaveLength(6);
		await user.keyboard('{ArrowDown}{Escape}');

		await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
		expect(trigger).toHaveFocus();
		expect(screen.getByRole('button', { name: 'Hide page controls' })).toBeVisible();
		await user.keyboard('{Escape}');
		expect(screen.queryByRole('button', { name: 'Hide page controls' })).toBeNull();
	});

	it.each(['translated', 'partial'] as const)(
		'offers restoration without Translate page after a %s result',
		async (phase) => {
			await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
			const translated = state();
			translated.control!.phase = phase;
			translated.control!.snapshot.hasAppliedContent = true;
			translated.control!.snapshot.state =
				phase === 'translated' ? 'translated' : 'partially_translated';
			const { backend } = harness(translated);

			const restore = await screen.findByRole('button', { name: 'Restore original' });
			expect(screen.queryByRole('button', { name: 'Translate page' })).toBeNull();
			expect(screen.getByRole('heading', { name: 'Page translated' })).toBeVisible();
			fireEvent.click(screen.getByRole('button', { name: 'Hide page controls' }));
			const launcher = screen.getByRole('button', { name: 'Page translation: Page translated' });
			expect(launcher).toHaveAttribute('data-phase', 'translated');
			fireEvent.click(launcher);
			fireEvent.click(restore);
			expect(backend.controlPage).toHaveBeenCalledWith({
				action: 'restore',
				expectedTabId: 7,
				sessionId: 'document',
			});
		},
	);

	it('shows the untranslated state when a partial run applied no content', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const skipped = state();
		skipped.control!.phase = 'partial';
		skipped.control!.snapshot.state = 'partially_translated';
		skipped.control!.snapshot.counts.skipped = 1;
		harness(skipped);

		expect(await screen.findByRole('heading', { name: 'Translate this page?' })).toBeVisible();
		expect(screen.getByRole('button', { name: 'Translate page' })).toBeEnabled();
		expect(screen.queryByRole('button', { name: 'Restore original' })).toBeNull();
	});

	it('shows the site favicon in the compact translated launcher', async () => {
		const getTab = vi.spyOn(browser.tabs, 'get').mockImplementation(
			async () =>
				({
					id: 7,
					url: 'https://example.com/page',
					favIconUrl: 'https://example.com/icon.png',
				}) as Browser.tabs.Tab,
		);
		try {
			const translated = state();
			translated.control!.phase = 'translated';
			translated.control!.snapshot.hasAppliedContent = true;
			harness(translated);
			const launcher = await screen.findByRole('button', {
				name: 'Page translation: Page translated',
			});

			await waitFor(() =>
				expect(launcher.querySelector('img')).toHaveAttribute(
					'src',
					'https://example.com/icon.png',
				),
			);
			expect(launcher).toHaveTextContent('Page translated');
			fireEvent.error(launcher.querySelector('img')!);
			expect(launcher.querySelector('img')).toBeNull();
			expect(launcher.querySelector('.gl-page-controls__favicon svg')).toBeInTheDocument();
		} finally {
			getTab.mockRestore();
		}
	});

	it('shows translation status and Cancel without a progress bar', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const running = state();
		running.control!.phase = 'translating';
		running.control!.snapshot.progress = { completed: 1, total: 2, percentage: 50 };
		const { backend } = harness(running);
		expect(await screen.findByRole('heading', { name: 'Translating page…' })).toBeVisible();
		expect(screen.queryByRole('progressbar')).toBeNull();
		expect(document.querySelector('.gl-page-controls__status')).toBeNull();
		expect(screen.getByRole('button', { name: 'Page source language' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Page target language' })).toBeDisabled();
		fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(backend.controlPage).toHaveBeenCalledWith({
			action: 'cancel',
			expectedTabId: 7,
			sessionId: 'document',
		});
	});

	it('changes the page pair through the shared picker and sends the selected pair only on Translate', async () => {
		const user = userEvent.setup();
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const { backend } = harness(state(), [
			...pairs,
			{ sourceLanguage: 'en', targetLanguage: 'fr' },
			{ sourceLanguage: 'de', targetLanguage: 'en' },
		]);
		const target = await screen.findByRole('button', { name: 'Page target language' });
		await user.click(target);
		expect(target).toHaveAttribute('aria-expanded', 'true');
		await user.click(screen.getByRole('option', { name: 'French' }));
		expect(target).toHaveTextContent('French');
		expect(target).toHaveAttribute('aria-expanded', 'false');
		await waitFor(() => expect(target).toHaveFocus());
		await user.click(screen.getByRole('button', { name: 'Page source language' }));
		await user.click(screen.getByRole('option', { name: 'German' }));
		expect(target).toHaveTextContent('English');
		expect(backend.controlPage).not.toHaveBeenCalled();
		await user.click(screen.getByRole('button', { name: 'Translate page' }));

		expect(backend.controlPage).toHaveBeenCalledWith({
			action: 'translate',
			expectedTabId: 7,
			sessionId: 'document',
			sourceLanguage: 'de',
			targetLanguage: 'en',
		});
	});

	it('swaps the page language pair with the keyboard without starting translation', async () => {
		const user = userEvent.setup();
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const { backend } = harness(state(), [
			...pairs,
			{ sourceLanguage: 'es', targetLanguage: 'en' },
		]);
		const swap = await screen.findByRole('button', { name: 'Swap page languages' });
		swap.focus();
		await user.keyboard('{Enter}');

		expect(screen.getByRole('button', { name: 'Page source language' })).toHaveTextContent(
			'Spanish',
		);
		expect(screen.getByRole('button', { name: 'Page target language' })).toHaveTextContent(
			'English',
		);
		expect(backend.controlPage).not.toHaveBeenCalled();
		expect(screen.getByLabelText('Text to translate')).toHaveValue('Saved text');
		await user.click(screen.getByRole('button', { name: 'Translate page' }));

		expect(backend.controlPage).toHaveBeenCalledWith({
			action: 'translate',
			expectedTabId: 7,
			sessionId: 'document',
			sourceLanguage: 'es',
			targetLanguage: 'en',
		});
	});

	it('disables swap when the reverse page pair is unavailable', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const { backend } = harness();
		const swap = await screen.findByRole('button', { name: 'Swap page languages' });
		expect(swap).toBeDisabled();
		fireEvent.click(swap);
		expect(screen.getByRole('button', { name: 'Page source language' })).toHaveTextContent(
			'English',
		);
		expect(backend.controlPage).not.toHaveBeenCalled();
	});

	it('disables swap while page translation is running even when the reverse pair exists', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const running = state();
		running.control!.phase = 'translating';
		harness(running, [...pairs, { sourceLanguage: 'es', targetLanguage: 'en' }]);

		expect(await screen.findByRole('button', { name: 'Swap page languages' })).toBeDisabled();
	});

	it('returns focus to the launcher on Hide and Escape without cancelling page work', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const running = state();
		running.control!.phase = 'downloading';
		const { backend } = harness(running);
		const hide = await screen.findByRole('button', { name: 'Hide page controls' });
		expect(hide).toHaveFocus();
		fireEvent.click(hide);

		const launcher = screen.getByRole('button', { name: /Page translation/ });
		expect(launcher).toHaveFocus();
		expect(screen.queryByRole('region', { name: 'Downloading translation resources…' })).toBeNull();
		fireEvent.click(launcher);
		fireEvent.keyDown(screen.getByRole('button', { name: 'Hide page controls' }), {
			key: 'Escape',
		});

		expect(screen.getByRole('button', { name: /Page translation/ })).toHaveFocus();
		expect(backend.controlPage).not.toHaveBeenCalled();
	});

	it('omits the page launcher when the active page cannot be controlled', async () => {
		harness({ tabId: null, control: null });

		expect(await screen.findByLabelText('Text to translate')).toHaveValue('Saved text');
		expect(screen.queryByRole('button', { name: /Page translation/ })).toBeNull();
		expect(document.querySelector('.gl-page-controls-slot')).toBeNull();
	});

	it.each(['switch', 'title', 'subtitle'] as const)(
		'toggles site translation from the %s',
		async (target) => {
			await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
			const { backend } = harness();
			const toggle = await screen.findByRole('switch', {
				name: 'Translate pages on this site automatically',
			});

			expect(toggle).not.toBeChecked();
			expect(screen.getByText('Only when you press Translate page.')).toBeVisible();
			const user = userEvent.setup();
			const clickTarget =
				target === 'switch'
					? toggle
					: screen.getByText(
							target === 'title'
								? 'Translate pages on this site automatically'
								: 'Only when you press Translate page.',
						);
			await user.click(clickTarget);

			expect(backend.controlPage).toHaveBeenCalledTimes(1);

			expect(backend.controlPage).toHaveBeenCalledWith({
				action: 'setAutoTranslate',
				enabled: true,
				expectedTabId: 7,
				sessionId: 'document',
				sourceLanguage: 'en',
				targetLanguage: 'es',
			});
		},
	);

	it('shows the enabled state of site automatic translation', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const on = state();
		on.control!.autoTranslate = true;
		harness(on);

		expect(
			await screen.findByRole('switch', { name: 'Translate pages on this site automatically' }),
		).toBeChecked();
		expect(
			screen.getByText('New pages in this language start translation on their own.'),
		).toBeVisible();
	});

	it('does not apply a delayed command response to a different active document', async () => {
		await browser.storage.session.set({ [PAGE_CARD_STORAGE_KEY + '7:document']: true });
		const { backend, change } = harness();
		let finish: (value: PageControlStateResult) => void = () => {};
		backend.controlPage.mockImplementation(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		fireEvent.click(await screen.findByRole('button', { name: 'Translate page' }));
		const next = state();
		next.control!.sessionId = 'next';
		next.control!.origin = 'https://next.example';
		change(next);
		await fakeBrowser.tabs.onActivated.trigger({ tabId: 7, windowId: 1 });
		await waitFor(() =>
			expect(screen.getByRole('button', { name: 'Translate page' })).toBeVisible(),
		);
		await act(async () => {
			finish(state());
		});

		expect(screen.getByText('next.example')).toBeVisible();
	});
});

describe('excluded elements block', () => {
	it('shows the empty state and starts the page picker from the screen', async () => {
		const initial = state();
		initial.control!.autoEligible = false;
		const onPickerStarted = vi.fn();
		const { backend } = harness(initial, pairs, [], true, onPickerStarted);
		const user = userEvent.setup();

		await screen.findByRole('button', { name: /Page translation/ });
		await user.click(screen.getByRole('button', { name: /Page translation/ }));

		expect(
			await screen.findByText(
				'No excluded elements yet. Use Select element to point at one on the page.',
			),
		).toBeInTheDocument();

		await user.click(screen.getByRole('button', { name: 'Select element' }));

		await waitFor(() => expect(backend.startElementPicker).toHaveBeenCalledWith(7, 'document'));
		// The popup itself closes so the page is visible while the user picks.
		expect(onPickerStarted).toHaveBeenCalledTimes(1);
		expect(await screen.findByRole('button', { name: 'Select element' })).toBeInTheDocument();

		// The preference is written through an unawaited promise, so the stored
		// value is polled: the popup the background reopens after the pick must
		// come back on this screen, and a picker that collapsed the screen would
		// write false instead.
		await waitFor(async () => {
			const stored = await browser.storage.session.get(PAGE_CARD_STORAGE_KEY + '7:document');

			expect(stored[PAGE_CARD_STORAGE_KEY + '7:document']).toBe(true);
		});
	});

	it('keeps the popup open when the picker refuses to start', async () => {
		const initial = state();
		initial.control!.autoEligible = false;
		const onPickerStarted = vi.fn();
		const { backend } = harness(initial, pairs, [], true, onPickerStarted);

		backend.startElementPicker = vi.fn(async () => ({ started: false }));
		const user = userEvent.setup();

		await screen.findByRole('button', { name: /Page translation/ });
		await user.click(screen.getByRole('button', { name: /Page translation/ }));
		await user.click(screen.getByRole('button', { name: 'Select element' }));

		await waitFor(() => expect(backend.startElementPicker).toHaveBeenCalled());
		expect(onPickerStarted).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
	});

	it('lists saved rules and toggles or deletes them', async () => {
		const initial = state();
		initial.control!.autoEligible = false;
		const { backend } = harness(initial, pairs, [ruleEntry()]);
		const user = userEvent.setup();

		await screen.findByRole('button', { name: /Page translation/ });
		await user.click(screen.getByRole('button', { name: /Page translation/ }));

		expect(await screen.findByText('Comments · div')).toBeInTheDocument();
		expect(screen.getByText('#comments')).toBeInTheDocument();

		await user.click(screen.getByRole('switch', { name: 'Exclude Comments · div' }));
		await waitFor(() =>
			expect(backend.toggleElementRule).toHaveBeenCalledWith(
				'https://example.com',
				'rule-1',
				false,
			),
		);

		await user.click(
			screen.getByRole('button', { name: 'Delete excluded element Comments · div' }),
		);
		await waitFor(() =>
			expect(backend.removeElementRule).toHaveBeenCalledWith('https://example.com', 'rule-1'),
		);
		await waitFor(() => expect(screen.queryByText('Comments · div')).toBeNull());
	});

	it('keeps the block out of the screen when no controller is provided', async () => {
		const initial = state();
		initial.control!.autoEligible = false;
		harness(initial, pairs, [], false);
		const user = userEvent.setup();

		await screen.findByRole('button', { name: /Page translation/ });
		await user.click(screen.getByRole('button', { name: /Page translation/ }));

		expect(screen.queryByText('Excluded elements')).toBeNull();
	});
});
