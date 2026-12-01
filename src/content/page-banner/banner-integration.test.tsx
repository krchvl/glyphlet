// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { PageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import type { PageStateSnapshot } from '@/shared/messaging';

import { createBannerIntegration } from './banner-integration';
import type { BannerStartMode } from './banner-integration';
import { disposePageBanner } from './mount-page-banner';
import type { BannerPreferencesStore } from './preferences-store';

const SESSION_ID = 'session-1';

const PAIRS = [
	{ sourceLanguage: 'ru', targetLanguage: 'en' },
	{ sourceLanguage: 'en', targetLanguage: 'ru' },
];

function idleSnapshot(overrides: Partial<PageStateSnapshot> = {}): PageStateSnapshot {
	return {
		state: 'idle',
		sourceLanguage: null,
		targetLanguage: null,
		counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
		hasAppliedContent: false,
		hasRestorationConflicts: false,
		error: null,
		...overrides,
	};
}

function createRuntime(initial: PageStateSnapshot) {
	let snapshot = initial;

	const runtime: PageTranslationRuntime = {
		start: vi.fn(() => snapshot),
		stop: vi.fn(),
		restore: vi.fn(() => {
			snapshot = idleSnapshot();

			return {
				restored: true,
				report: { status: 'restored' as const, segments: [], unrestorableSegmentIds: [] },
				snapshot,
			};
		}),
		snapshot: () => snapshot,
		dispose: vi.fn(),
	};

	return {
		runtime,
		setSnapshot: (next: PageStateSnapshot) => {
			snapshot = next;
		},
	};
}

function createPreferences(never: string[] = []) {
	const preferences: BannerPreferencesStore = {
		load: vi.fn(async () => ({
			neverTranslateLanguages: never,
			siteSnoozes: {},
		})),
		readStoredTargetLanguage: vi.fn(async () => null),
		readStoredDefaultTargetLanguage: vi.fn(async () => null),
		saveNeverTranslateLanguage: vi.fn(async () => undefined),
		saveSiteSnooze: vi.fn(async () => undefined),
	};

	return preferences;
}

function createHarness(options: {
	mode?: BannerStartMode;
	initialSnapshot?: PageStateSnapshot;
	never?: string[];
	startResults?: Array<Record<string, unknown>>;
	downloadOutcome?: 'completed' | 'interrupted';
	declaredLanguage?: string;
	pairs?: typeof PAIRS;
}) {
	document.documentElement.lang = options.declaredLanguage ?? 'ru';
	const pairs = options.pairs ?? PAIRS;
	const { runtime, setSnapshot } = createRuntime(options.initialSnapshot ?? idleSnapshot());
	const preferences = createPreferences(options.never);
	const startResults = [...(options.startResults ?? [])];
	let startCalls = 0;
	let downloadStatusCalls = 0;
	let pairStatusCalls = 0;

	const send = vi.fn(async (type: string) => {
		switch (type) {
			case 'catalog.languages':
				return {
					languages: [
						...new Set(pairs.flatMap((pair) => [pair.sourceLanguage, pair.targetLanguage])),
					],
					pairs,
				};
			case 'catalog.pairStatuses':
				pairStatusCalls += 1;

				return {
					statuses: [
						{
							sourceLanguage: 'ru',
							targetLanguage: 'en',
							ready: true,
							status: 'installed' as const,
							installedBytes: 2048,
						},
					],
				};
			case 'translation.page.start': {
				startCalls += 1;
				const next = startResults.shift();

				if (next !== undefined) {
					return next;
				}

				setSnapshot(idleSnapshot({ state: 'translating' }));

				return { started: true, state: idleSnapshot({ state: 'translating' }), tabId: 7 };
			}
			case 'translation.page.download':
				return { models: [{ modelId: 'ru-en', operationId: 'op-1' }], tabId: 7 };
			case 'translation.page.downloadStatus':
				downloadStatusCalls += 1;

				return {
					operations: [
						{
							modelId: 'ru-en',
							operationId: 'op-1',
							status: options.downloadOutcome ?? 'completed',
						},
					],
					tabId: 7,
				};
			case 'translation.page.prepare':
				return { sourceLanguage: 'ru', missingModels: [], tabId: 7 };
			case 'translation.page.cancelDownload':
				return { cancelled: true };
			case 'translation.page.cancel':
				return { stopped: true, tabId: 7 };
			default:
				throw new Error(`Unexpected request: ${type}`);
		}
	});

	const integration = createBannerIntegration({
		send: send as never,
		runtime,
		preferences,
		sessionId: SESSION_ID,
		mode: options.mode ?? 'automatic',
	});

	return {
		integration,
		runtime,
		preferences,
		send,
		setSnapshot,
		getStartCalls: () => startCalls,
		getDownloadStatusCalls: () => downloadStatusCalls,
		getPairStatusCalls: () => pairStatusCalls,
	};
}

function getShadowRoot(): ShadowRoot {
	// The shadow root is closed; tests reach it through the mount controller.
	const controller = (
		window as unknown as { __glyphletBannerController?: { shadowRoot?: ShadowRoot } }
	).__glyphletBannerController;

	if (!controller?.shadowRoot) {
		throw new Error('The banner host was not mounted.');
	}

	return controller.shadowRoot;
}

function getBannerView() {
	return within(getShadowRoot() as unknown as HTMLElement);
}

function queryPill(): Element | null {
	return getShadowRoot().querySelector('.gl-page-banner-pill');
}

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();
	Element.prototype.getAnimations ??= () => [];

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
});

afterEach(() => {
	disposePageBanner();
	cleanup();
	document.documentElement.lang = '';
	vi.useRealTimers();
});

describe('banner integration', () => {
	it('shows the banner automatically when the page language differs', async () => {
		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		const view = getBannerView();

		expect(view.getByText(/looks like this page is in/i)).toHaveTextContent(
			'Looks like this page is in Russian',
		);
		expect(view.getByRole('button', { name: 'Translate page' })).toBeEnabled();
	});

	it('auto-shows with a supported fallback target when the browser language has no pair', async () => {
		const harness = createHarness({
			declaredLanguage: 'zh-CN',
			pairs: [
				{ sourceLanguage: 'en', targetLanguage: 'ru' },
				{ sourceLanguage: 'ru', targetLanguage: 'en' },
				{ sourceLanguage: 'zh-hans', targetLanguage: 'en' },
			],
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		const view = getBannerView();

		expect(view.getByText(/looks like this page is in/i)).toHaveTextContent(
			'Looks like this page is in Simplified Chinese',
		);
		expect(view.getByRole('button', { name: 'Translate page' })).toBeEnabled();
	});

	it('loads pair statuses only when the full picker opens', async () => {
		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		const view = getBannerView();

		expect(harness.getPairStatusCalls()).toBe(0);

		await act(async () => {
			fireEvent.click(view.getByRole('button', { name: 'Page language: Russian' }));
		});

		await act(async () => {
			fireEvent.click(view.getByRole('menuitem', { name: 'More languages…' }));
		});

		expect(harness.getPairStatusCalls()).toBe(1);
		expect(view.getByTestId('language-info')).toHaveTextContent('Installed');
		expect(view.getByTestId('language-info')).toHaveTextContent('2 KB on this device');
	});

	it('does not auto-show in manual mode, but reveal opens the banner', async () => {
		const harness = createHarness({ mode: 'manual' });

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		expect(document.querySelector('glyphlet-page-banner')).toBeNull();

		await act(async () => {
			await expect(harness.integration.reveal()).resolves.toBe(true);
		});

		expect(getBannerView().getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
	});

	it('respects suppression for auto-show but not for a manual reveal', async () => {
		const harness = createHarness({ never: ['ru'] });

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		expect(document.querySelector('glyphlet-page-banner')).toBeNull();

		await act(async () => {
			await expect(harness.integration.reveal()).resolves.toBe(true);
		});

		expect(getBannerView().getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
	});

	it('fills the translating pill border from the bottom centre', async () => {
		vi.useFakeTimers();

		const harness = createHarness({
			initialSnapshot: idleSnapshot({
				state: 'translating',
				progress: { completed: 1, total: 2, percentage: 50 },
			}),
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		const border = queryPill()?.querySelector(
			'.gl-page-banner-pill__border-progress',
		) as HTMLElement | null;

		expect(border).not.toBeNull();
		expect(border?.style.getPropertyValue('--gl-pill-progress-x')).toBe('35.5%');
		expect(border?.style.getPropertyValue('--gl-pill-progress-y')).toBe('71%');

		harness.setSnapshot(
			idleSnapshot({
				state: 'translating',
				progress: { completed: 1, total: 4, percentage: 25 },
			}),
		);

		await act(async () => {
			vi.advanceTimersByTime(1000);
		});
		await act(async () => {});

		expect(
			queryPill()?.querySelector('.gl-page-banner-pill__border-progress')?.getAttribute('style'),
		).toContain('--gl-pill-progress-y: 35.5%');
	});

	it('downloads missing models and starts the translation without another click', async () => {
		vi.useFakeTimers();

		const harness = createHarness({
			startResults: [
				{
					started: false,
					missingModels: [{ modelId: 'ru-en', status: 'not_installed' }],
					tabId: 7,
				},
			],
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));

		await act(async () => {});

		expect(getBannerView().queryByRole('button', { name: 'Downloading…' })).toBeNull();
		expect(getBannerView().getByRole('status')).toHaveTextContent(
			'Downloading the translation model…',
		);
		expect(queryPill()).toHaveClass('gl-page-banner-pill--progress');

		await act(async () => {
			vi.advanceTimersByTime(1000);
		});
		await act(async () => {});

		expect(harness.getDownloadStatusCalls()).toBeGreaterThan(0);
		expect(harness.getStartCalls()).toBe(2);
		expect(getBannerView().queryByRole('button', { name: 'Translating…' })).toBeNull();
		expect(getBannerView().getByRole('button', { name: 'Cancel' })).toBeEnabled();
		expect(getBannerView().getByRole('status')).toHaveTextContent('Translating…');
	});

	it('keeps only the actions when the translation completes', async () => {
		vi.useFakeTimers();

		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		await act(async () => {});

		expect(getBannerView().getByRole('status')).toHaveTextContent('Translating…');
		expect(getBannerView().queryByRole('button', { name: 'Restore original' })).toBeNull();

		harness.setSnapshot(
			idleSnapshot({
				state: 'translated',
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				counts: { applied: 3, failed: 0, skipped: 0, deferred: 0 },
				hasAppliedContent: true,
			}),
		);

		await act(async () => {
			vi.advanceTimersByTime(500);
		});
		await act(async () => {});

		const view = getBannerView();

		expect(view.getByRole('button', { name: 'Restore original' })).toBeEnabled();
		expect(view.queryByRole('status')).toBeNull();
		expect(queryPill()).toBeNull();
	});

	it('shows no status line for partially translated pages', async () => {
		const harness = createHarness({
			initialSnapshot: idleSnapshot({
				state: 'partially_translated',
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				counts: { applied: 3, failed: 0, skipped: 2, deferred: 0 },
				hasAppliedContent: true,
			}),
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		const view = getBannerView();

		expect(view.getByRole('button', { name: 'Restore original' })).toBeEnabled();
		expect(view.queryByRole('status')).toBeNull();
		expect(view.queryByText('Some parts of the page could not be translated.')).toBeNull();
	});

	it('keeps the restore-conflict warning on partial restoration', async () => {
		const harness = createHarness({
			initialSnapshot: idleSnapshot({
				state: 'translated',
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				counts: { applied: 3, failed: 0, skipped: 0, deferred: 0 },
				hasAppliedContent: true,
			}),
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		vi.mocked(harness.runtime.restore).mockImplementation(() => ({
			restored: false,
			report: { status: 'conflicted', segments: [], unrestorableSegmentIds: [] },
			snapshot: idleSnapshot({ hasAppliedContent: true }),
		}));
		harness.setSnapshot(idleSnapshot({ hasAppliedContent: true }));

		fireEvent.click(getBannerView().getByRole('button', { name: 'Restore original' }));
		await act(async () => {});

		const view = getBannerView();

		expect(view.getByRole('status')).toHaveTextContent(
			'Some parts of the page could not be restored.',
		);
		expect(view.getByRole('status')).toHaveClass('gl-page-banner__status--warning');
	});

	it('does not start a translation after the banner is closed during a download', async () => {
		vi.useFakeTimers();

		const harness = createHarness({
			startResults: [
				{
					started: false,
					missingModels: [{ modelId: 'ru-en', status: 'not_installed' }],
					tabId: 7,
				},
			],
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		await act(async () => {});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Close' }));

		await act(async () => {
			vi.advanceTimersByTime(5000);
		});
		await act(async () => {});

		expect(harness.getStartCalls()).toBe(1);
	});

	it('cancels the pair download when the banner closes during a download', async () => {
		vi.useFakeTimers();

		const harness = createHarness({
			startResults: [
				{
					started: false,
					missingModels: [{ modelId: 'ru-en', status: 'not_installed' }],
					tabId: 7,
				},
			],
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		await act(async () => {});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Close' }));
		await act(async () => {});

		const cancelRequest = harness.send.mock.calls.find(
			([type]) => type === 'translation.page.cancelDownload',
		);

		expect(cancelRequest).toEqual([
			'translation.page.cancelDownload',
			{ sourceLanguage: 'ru', targetLanguage: 'en' },
		]);
	});

	it('allows a new start after a start that went stale behind the closed banner', async () => {
		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		let releaseStart: (value: { started: boolean; tabId: number }) => void = () => {};
		const startGate = new Promise<{ started: boolean; tabId: number }>((resolve) => {
			releaseStart = resolve;
		});

		harness.send.mockImplementationOnce(() => startGate);
		const startRequestCount = () =>
			harness.send.mock.calls.filter(([type]) => type === 'translation.page.start').length;

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		await act(async () => {});

		expect(startRequestCount()).toBe(1);

		fireEvent.click(getBannerView().getByRole('button', { name: 'Close' }));

		await act(async () => {
			releaseStart({ started: false, tabId: 7 });
		});

		await act(async () => {
			await harness.integration.reveal();
		});

		await act(async () => {
			fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		});

		expect(startRequestCount()).toBe(2);
	});

	it('does not start a translation after the intent went stale during prepare', async () => {
		vi.useFakeTimers();

		const harness = createHarness({
			startResults: [
				{
					started: false,
					missingModels: [{ modelId: 'ru-en', status: 'not_installed' }],
					tabId: 7,
				},
			],
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		const startRequestCount = () =>
			harness.send.mock.calls.filter(([type]) => type === 'translation.page.start').length;

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		await act(async () => {});

		expect(startRequestCount()).toBe(1);

		const originalSend = harness.send.getMockImplementation();
		let releasePrepare: (value: {
			sourceLanguage: string;
			missingModels: unknown[];
			tabId: number;
		}) => void = () => {};

		harness.send.mockImplementation(async (type: string) => {
			if (type === 'translation.page.prepare') {
				return new Promise((resolve) => {
					releasePrepare = resolve as typeof releasePrepare;
				});
			}

			return originalSend!(type);
		});

		await act(async () => {
			vi.advanceTimersByTime(1000);
		});

		// The user suppresses the language while the prepare round-trip is in
		// flight: the intent deactivates without disposing the integration.
		fireEvent.click(getBannerView().getByRole('button', { name: 'More options' }));
		fireEvent.click(getBannerView().getByRole('menuitem', { name: 'Never translate Russian' }));

		await act(async () => {
			releasePrepare({ sourceLanguage: 'ru', missingModels: [], tabId: 7 });
		});

		expect(startRequestCount()).toBe(1);
	});

	it('reflects translation state in a banner rebuilt after the page removed the host', async () => {
		vi.useFakeTimers();

		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		document.querySelector('glyphlet-page-banner')!.remove();

		await act(async () => {
			await harness.integration.reveal();
		});

		expect(getBannerView().getByRole('button', { name: 'Translate page' })).toBeEnabled();

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		await act(async () => {});

		harness.setSnapshot(
			idleSnapshot({
				state: 'translated',
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				counts: { applied: 3, failed: 0, skipped: 0, deferred: 0 },
				hasAppliedContent: true,
			}),
		);

		await act(async () => {
			vi.advanceTimersByTime(500);
		});
		await act(async () => {});

		expect(getBannerView().getByRole('button', { name: 'Restore original' })).toBeEnabled();
	});

	it('restores the original page from the translated state', async () => {
		const harness = createHarness({
			initialSnapshot: idleSnapshot({
				state: 'translated',
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				counts: { applied: 3, failed: 0, skipped: 0, deferred: 0 },
				hasAppliedContent: true,
			}),
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Restore original' }));

		await act(async () => {});

		expect(harness.runtime.restore).toHaveBeenCalledTimes(1);
		await waitFor(() => {
			expect(getBannerView().getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		});
	});

	it('stops and restores before disposing during teardown', async () => {
		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		const result = await harness.integration.teardown();

		expect(result).toEqual({ disposed: true, restoration: 'restored' });
		expect(harness.runtime.stop).toHaveBeenCalledTimes(1);
		expect(harness.runtime.restore).toHaveBeenCalledTimes(1);
		expect(vi.mocked(harness.runtime.stop).mock.invocationCallOrder[0]).toBeLessThan(
			vi.mocked(harness.runtime.restore).mock.invocationCallOrder[0]!,
		);
		expect(harness.runtime.dispose).toHaveBeenCalledTimes(1);
		expect(document.querySelector('glyphlet-page-banner')).toBeNull();
	});

	it('surfaces an interrupted model download and offers a retry', async () => {
		vi.useFakeTimers();

		const harness = createHarness({
			startResults: [
				{
					started: false,
					missingModels: [{ modelId: 'ru-en', status: 'not_installed' }],
					tabId: 7,
				},
			],
			downloadOutcome: 'interrupted',
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Translate page' }));
		await act(async () => {});
		await act(async () => {
			vi.advanceTimersByTime(1000);
		});
		await act(async () => {});

		const view = getBannerView();

		expect(view.getByRole('status')).toHaveTextContent(
			'The translation model download failed. Try again.',
		);
		expect(view.getByRole('button', { name: 'Try again' })).toBeEnabled();
		expect(harness.getStartCalls()).toBe(1);
	});

	it('keeps a banner reopened during a pending never-translate save', async () => {
		vi.useFakeTimers();

		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		let releaseSave: () => void = () => {};
		const saveGate = new Promise<void>((resolve) => {
			releaseSave = resolve;
		});

		vi.mocked(harness.preferences.saveNeverTranslateLanguage).mockImplementationOnce(
			() => saveGate,
		);

		fireEvent.click(getBannerView().getByRole('button', { name: 'More options' }));
		fireEvent.click(getBannerView().getByRole('menuitem', { name: 'Never translate Russian' }));
		await act(async () => {});

		// The user re-reveals the banner for a fresh interaction while the
		// preference write is still in flight.
		await act(async () => {
			await harness.integration.reveal();
		});

		await act(async () => {
			releaseSave();
		});
		await act(async () => {
			vi.advanceTimersByTime(500);
		});
		await act(async () => {});

		expect(getBannerView().getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		expect(queryPill()).toBeNull();
	});

	it('shows a confirmation pill after the language is never-translated', async () => {
		vi.useFakeTimers();

		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'More options' }));
		fireEvent.click(getBannerView().getByRole('menuitem', { name: 'Never translate Russian' }));

		await act(async () => {});

		// While the banner plays its exit animation the confirmation waits: the
		// pill must not overlap the leaving banner.
		await act(async () => {
			vi.advanceTimersByTime(100);
		});
		expect(queryPill()).toBeNull();

		await act(async () => {
			vi.advanceTimersByTime(400);
		});
		await act(async () => {});

		const view = getBannerView();

		expect(view.getByRole('status')).toHaveTextContent('Never translate Russian.');
		expect(view.queryByRole('button', { name: 'Translate page' })).toBeNull();

		await act(async () => {
			vi.advanceTimersByTime(4700);
		});
		await act(async () => {});

		expect(view.getByRole('status')).toBeInTheDocument();

		await act(async () => {
			vi.advanceTimersByTime(1200);
		});
		await act(async () => {});

		expect(view.queryByRole('status')).toBeNull();
	});

	it('shows a confirmation pill after the site snooze and clears it on reveal', async () => {
		vi.useFakeTimers();

		const harness = createHarness({});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'More options' }));
		fireEvent.click(getBannerView().getByRole('menuitem', { name: 'For 1 hour' }));

		await act(async () => {});
		await act(async () => {
			vi.advanceTimersByTime(500);
		});
		await act(async () => {});

		expect(getBannerView().getByRole('status')).toHaveTextContent('Hidden for this site.');

		await act(async () => {
			await harness.integration.reveal();
		});

		expect(getBannerView().getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		expect(getBannerView().queryByRole('status')).toBeNull();
	});

	it('reports the restored page as a temporary pill', async () => {
		vi.useFakeTimers();

		const harness = createHarness({
			initialSnapshot: idleSnapshot({
				state: 'translated',
				sourceLanguage: 'ru',
				targetLanguage: 'en',
				counts: { applied: 3, failed: 0, skipped: 0, deferred: 0 },
				hasAppliedContent: true,
			}),
		});

		await act(async () => {
			await harness.integration.initializeAutoShow();
		});

		fireEvent.click(getBannerView().getByRole('button', { name: 'Restore original' }));
		await act(async () => {});

		const view = getBannerView();

		expect(view.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		expect(view.getByRole('status')).toHaveTextContent('Original page restored.');
		expect(queryPill()).toHaveClass('gl-page-banner-pill--success');

		await act(async () => {
			vi.advanceTimersByTime(5421);
		});
		await act(async () => {});

		expect(view.queryByRole('status')).toBeNull();
	});
});
