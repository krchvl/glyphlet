// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContentController } from '@/content/content-controller';
import type { TabTranslationControls } from './tab-translation-controls';
import type { PageStateSnapshot } from '@/shared/messaging';
import type { SiteAutoTranslateSites } from '@/shared/site-auto-translate';
import type { LanguagePair } from '@/shared/languages';
import { createPageCoordinator } from './page-coordinator';

function harness(
	options: {
		sites?: SiteAutoTranslateSites;
		hidden?: boolean;
		pairs?: LanguagePair[];
		declaredLanguage?: string;
		defaultSourceLanguage?: string;
	} = {},
) {
	document.documentElement.lang = options.declaredLanguage ?? 'en';
	vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('es');
	let snapshot: PageStateSnapshot = {
		state: 'idle',
		sourceLanguage: null,
		targetLanguage: null,
		counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
		hasAppliedContent: false,
		hasRestorationConflicts: false,
		error: null,
	};
	let installed = false;
	let outcome = 'downloading';
	const runtime: TabTranslationControls = {
		snapshot: () => snapshot,
		refresh: vi.fn(async () => {}),
		stop: vi.fn(async () => {
			snapshot = { ...snapshot, state: 'idle' };
		}),
		restore: vi.fn(async () => {
			snapshot = { ...snapshot, state: 'idle', hasAppliedContent: false };
			return {
				restored: true,
			};
		}),
		dispose: vi.fn(),
	};
	const send = vi.fn(async (type: string) => {
		switch (type) {
			case 'catalog.languages':
				return {
					languages: ['en', 'es', 'de'],
					pairs: options.pairs ?? [{ sourceLanguage: 'en', targetLanguage: 'es' }],
				};
			case 'translation.page.start':
				if (!installed) {
					return {
						started: false,
						tabId: 1,
						missingModels: [{ modelId: 'en-es', status: 'not_installed' }],
					};
				}
				snapshot = {
					...snapshot,
					state: 'translating',
					sourceLanguage: 'en',
					targetLanguage: 'es',
				};
				return { started: true, tabId: 1, state: snapshot };
			case 'translation.page.download':
				return { models: [{ modelId: 'en-es', operationId: 'op' }], tabId: 1 };
			case 'translation.page.downloadStatus':
				installed = outcome === 'completed';
				return { operations: [{ modelId: 'en-es', operationId: 'op', status: outcome }], tabId: 1 };
			case 'translation.page.cancelDownload':
				return { cancelled: true };
			default:
				throw new Error(`Unexpected ${type}`);
		}
	});
	let sites: SiteAutoTranslateSites = options.sites ?? {};
	const saveSiteAutoTranslate = vi.fn(
		async (origin: string, preference: { sourceLanguage: string; targetLanguage: string }) => {
			sites = { ...sites, [origin]: preference };
		},
	);
	const disableSiteAutoTranslate = vi.fn(async (origin: string) => {
		sites = { ...sites, [origin]: null };
	});
	const coordinator = createPageCoordinator({
		runtime,
		send: send as ContentController['send'],
		sessionId: 'document',
		onDisposed: vi.fn(),
		preferences: {
			load: async () => ({ neverTranslateLanguages: [], siteSnoozes: {} }),
			readStoredTargetLanguage: async () => 'es',
			readStoredDefaultTargetLanguage: async () => null,
			readStoredDefaultSourceLanguage: async () => options.defaultSourceLanguage ?? null,
			readSiteAutoTranslateSites: async () => sites,
			clearSuggestionExclusions: vi.fn(async () => {}),
			saveNeverTranslateLanguage: vi.fn(),
			saveSiteSnooze: vi.fn(),
			saveSiteAutoTranslate,
			disableSiteAutoTranslate,
		},
	});

	if (options.hidden === true) {
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
	}

	return {
		coordinator,
		runtime,
		send,
		sites: () => sites,
		saveSiteAutoTranslate,
		disableSiteAutoTranslate,
		complete: () => {
			outcome = 'completed';
		},
		fail: () => {
			outcome = 'failed';
		},
		applied: () => {
			snapshot = { ...snapshot, state: 'translated', hasAppliedContent: true };
		},
	};
}

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('page coordinator', () => {
	it('reads languages and state without downloading resources or mounting page UI', async () => {
		const { coordinator, send } = harness();
		const state = await coordinator.state();

		expect(state).toMatchObject({
			sessionId: 'document',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			phase: 'ready',
		});
		expect(send.mock.calls.map(([type]) => type)).toEqual(['catalog.languages']);
		expect(document.querySelector('glyphlet-page-banner')).toBeNull();
		coordinator.dispose();
	});

	it('finishes downloading and starts translation without any popup remaining open', async () => {
		vi.useFakeTimers();
		const { coordinator, complete, send } = harness();
		await coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' });
		await vi.advanceTimersByTimeAsync(0);

		expect((await coordinator.state()).phase).toBe('downloading');
		complete();
		await vi.advanceTimersByTimeAsync(1250);

		expect((await coordinator.state()).phase).toBe('translating');
		expect(send.mock.calls.filter(([type]) => type === 'translation.page.start')).toHaveLength(2);
		coordinator.dispose();
	});

	it('cancels the page consumer and never starts after a cancelled download', async () => {
		vi.useFakeTimers();
		const { coordinator, complete, send, runtime } = harness();
		await coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' });
		await vi.advanceTimersByTimeAsync(0);
		const cancelled = coordinator.command({ action: 'cancel' });
		complete();
		await vi.advanceTimersByTimeAsync(1250);
		await cancelled;

		expect(send).toHaveBeenCalledWith('translation.page.cancelDownload', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			sessionId: 'document',
		});
		expect(runtime.stop).toHaveBeenCalled();
		expect(send.mock.calls.filter(([type]) => type === 'translation.page.start')).toHaveLength(1);
		expect((await coordinator.state()).phase).toBe('ready');
		coordinator.dispose();
	});

	it('invalidates a pending start on SPA navigation', async () => {
		vi.useFakeTimers();
		const { coordinator, complete, send } = harness();
		await coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' });
		await vi.advanceTimersByTimeAsync(0);
		history.pushState({}, '', '/next');
		window.dispatchEvent(new PopStateEvent('popstate'));
		complete();
		await vi.advanceTimersByTimeAsync(1500);

		expect(send.mock.calls.filter(([type]) => type === 'translation.page.start')).toHaveLength(1);
		expect((await coordinator.state()).phase).toBe('ready');
		coordinator.dispose();
		history.replaceState({}, '', '/');
	});

	it('reports failed downloads and restores the original through the same runtime', async () => {
		vi.useFakeTimers();
		const { coordinator, fail, applied, runtime } = harness();
		await coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' });
		await vi.advanceTimersByTimeAsync(0);
		fail();
		await vi.advanceTimersByTimeAsync(1000);

		expect((await coordinator.state()).phase).toBe('error');
		applied();
		const restored = await coordinator.command({ action: 'restore' });

		expect(runtime.restore).toHaveBeenCalledOnce();
		expect(restored).toMatchObject({
			phase: 'ready',
			message: null,
			snapshot: { hasAppliedContent: false },
		});
		coordinator.dispose();
	});

	it('retains a partially restored runtime on permission revocation', async () => {
		const { coordinator, applied, runtime } = harness();
		applied();
		vi.mocked(runtime.restore).mockResolvedValue({ restored: false });

		expect(await coordinator.teardown()).toEqual({ disposed: false, restoration: 'partial' });
		expect(runtime.dispose).not.toHaveBeenCalled();
		expect(await coordinator.state()).toMatchObject({ revoked: true, autoEligible: false });
		await expect(
			coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' }),
		).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
		coordinator.dispose();
	});

	it('remembers the pair of an accepted manual translation for the site', async () => {
		const { coordinator, saveSiteAutoTranslate, sites } = harness();
		const state = await coordinator.command({
			action: 'translate',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		await vi.waitFor(() =>
			expect(saveSiteAutoTranslate).toHaveBeenCalledWith('http://localhost:3000', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
			}),
		);
		expect(sites()['http://localhost:3000']).toEqual({
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		expect(state.autoTranslate).toBe(true);
		expect(state.autoEligible).toBe(false);
		coordinator.dispose();
	});

	it('starts a remembered site pair without any command', async () => {
		const { coordinator, send } = harness({
			sites: {
				'http://localhost:3000': { sourceLanguage: 'en', targetLanguage: 'es' },
			},
		});
		coordinator.start();
		await vi.waitFor(() =>
			expect(send.mock.calls.map(([type]) => type)).toContain('translation.page.start'),
		);

		expect(await coordinator.state()).toMatchObject({
			phase: 'downloading',
			autoTranslate: true,
			autoEligible: false,
		});
		coordinator.dispose();
	});

	it('starts a remembered site pair on a page that declares nothing through the default source', async () => {
		const { coordinator, send } = harness({
			declaredLanguage: '',
			defaultSourceLanguage: 'en',
			sites: {
				'http://localhost:3000': { sourceLanguage: 'en', targetLanguage: 'es' },
			},
		});
		coordinator.start();
		await vi.waitFor(() =>
			expect(send.mock.calls.map(([type]) => type)).toContain('translation.page.start'),
		);

		expect(await coordinator.state()).toMatchObject({ autoTranslate: true });
		coordinator.dispose();
	});

	it('does not start a remembered site pair on a page that declares nothing without a default source', async () => {
		const { coordinator, send } = harness({
			declaredLanguage: '',
			sites: {
				'http://localhost:3000': { sourceLanguage: 'en', targetLanguage: 'es' },
			},
		});
		coordinator.start();
		await vi.waitFor(() => expect(send).toHaveBeenCalledWith('catalog.languages', {}));
		await Promise.resolve();

		expect(send.mock.calls.map(([type]) => type)).not.toContain('translation.page.start');
		expect((await coordinator.state()).autoTranslate).toBe(false);
		coordinator.dispose();
	});

	it('does not reuse a remembered pair for a page in another language', async () => {
		const { coordinator, send } = harness({
			sites: {
				'http://localhost:3000': { sourceLanguage: 'de', targetLanguage: 'es' },
			},
		});
		coordinator.start();
		await vi.waitFor(() => expect(send).toHaveBeenCalledWith('catalog.languages', {}));
		await Promise.resolve();

		expect(send.mock.calls.map(([type]) => type)).not.toContain('translation.page.start');
		expect((await coordinator.state()).autoTranslate).toBe(false);
		coordinator.dispose();
	});

	it('turns the site preference off and keeps it off after a manual translation', async () => {
		const { coordinator, disableSiteAutoTranslate, saveSiteAutoTranslate } = harness({
			sites: {
				'http://localhost:3000': { sourceLanguage: 'en', targetLanguage: 'es' },
			},
		});
		const off = await coordinator.command({
			action: 'setAutoTranslate',
			enabled: false,
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(disableSiteAutoTranslate).toHaveBeenCalledWith('http://localhost:3000');
		expect(off.autoTranslate).toBe(false);
		await coordinator.command({
			action: 'translate',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		expect(saveSiteAutoTranslate).not.toHaveBeenCalled();
		coordinator.dispose();
	});

	it('turns the site preference on with the selected pair', async () => {
		const { coordinator, saveSiteAutoTranslate, sites } = harness({
			pairs: [
				{ sourceLanguage: 'en', targetLanguage: 'es' },
				{ sourceLanguage: 'en', targetLanguage: 'de' },
			],
		});
		expect((await coordinator.state()).targetLanguage).toBe('es');

		const on = await coordinator.command({
			action: 'setAutoTranslate',
			enabled: true,
			sourceLanguage: 'en',
			targetLanguage: 'de',
		});

		expect(saveSiteAutoTranslate).toHaveBeenCalledWith('http://localhost:3000', {
			sourceLanguage: 'en',
			targetLanguage: 'de',
		});
		expect(on).toMatchObject({
			autoTranslate: true,
			sourceLanguage: 'en',
			targetLanguage: 'de',
		});
		expect(await coordinator.state()).toMatchObject({
			autoTranslate: true,
			...sites()['http://localhost:3000'],
		});
		coordinator.dispose();
	});

	it('keeps an explicit opt-out after an older manual save completes', async () => {
		const { coordinator, saveSiteAutoTranslate, sites } = harness();
		const saved = Promise.withResolvers<void>();
		const save = saveSiteAutoTranslate.getMockImplementation()!;
		saveSiteAutoTranslate.mockImplementationOnce(async (origin, pair) => {
			await save(origin, pair);
			await saved.promise;
		});
		await coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' });
		await coordinator.command({
			action: 'setAutoTranslate',
			enabled: false,
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		saved.resolve();

		expect((await coordinator.state()).autoTranslate).toBe(false);
		expect(sites()['http://localhost:3000']).toBeNull();
		coordinator.dispose();
	});

	it.each(['resolve', 'reject'] as const)(
		'keeps the latest enabled pair when an older enable operation %ss',
		async (outcome) => {
			const { coordinator, saveSiteAutoTranslate } = harness({
				pairs: [
					{ sourceLanguage: 'en', targetLanguage: 'es' },
					{ sourceLanguage: 'en', targetLanguage: 'de' },
				],
			});
			const saved = Promise.withResolvers<void>();
			saveSiteAutoTranslate.mockImplementationOnce(() => saved.promise);
			const older = coordinator
				.command({
					action: 'setAutoTranslate',
					enabled: true,
					sourceLanguage: 'en',
					targetLanguage: 'es',
				})
				.catch(() => undefined);
			await vi.waitFor(() => expect(saveSiteAutoTranslate).toHaveBeenCalledOnce());
			await coordinator.command({
				action: 'setAutoTranslate',
				enabled: true,
				sourceLanguage: 'en',
				targetLanguage: 'de',
			});

			if (outcome === 'resolve') saved.resolve();
			else saved.reject(new Error('Older save failed'));
			await older;

			expect(await coordinator.state()).toMatchObject({
				autoTranslate: true,
				sourceLanguage: 'en',
				targetLanguage: 'de',
			});
			coordinator.dispose();
		},
	);

	it('blocks manual preference saves while an explicit opt-out is pending', async () => {
		const { coordinator, disableSiteAutoTranslate, saveSiteAutoTranslate, sites } = harness();
		const saved = Promise.withResolvers<void>();
		const disable = disableSiteAutoTranslate.getMockImplementation()!;
		disableSiteAutoTranslate.mockImplementationOnce(async (origin) => {
			await saved.promise;
			await disable(origin);
		});
		const disabling = coordinator.command({
			action: 'setAutoTranslate',
			enabled: false,
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		await vi.waitFor(() => expect(disableSiteAutoTranslate).toHaveBeenCalledOnce());
		await coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' });
		saved.resolve();
		await disabling;

		expect(saveSiteAutoTranslate).not.toHaveBeenCalled();
		expect((await coordinator.state()).autoTranslate).toBe(false);
		expect(sites()['http://localhost:3000']).toBeNull();
		coordinator.dispose();
	});

	it('keeps the old pair and opt-out when enabling fails', async () => {
		const { coordinator, saveSiteAutoTranslate } = harness({
			sites: { 'http://localhost:3000': null },
			pairs: [
				{ sourceLanguage: 'en', targetLanguage: 'es' },
				{ sourceLanguage: 'en', targetLanguage: 'de' },
			],
		});
		saveSiteAutoTranslate.mockRejectedValueOnce(new Error('Storage failed'));
		await expect(
			coordinator.command({
				action: 'setAutoTranslate',
				enabled: true,
				sourceLanguage: 'en',
				targetLanguage: 'de',
			}),
		).rejects.toThrow('Storage failed');

		expect(await coordinator.state()).toMatchObject({ autoTranslate: false, targetLanguage: 'es' });
		await coordinator.command({ action: 'translate', sourceLanguage: 'en', targetLanguage: 'es' });
		expect(saveSiteAutoTranslate).toHaveBeenCalledOnce();
		coordinator.dispose();
	});

	it.each(['cancel', 'restore'] as const)(
		'does not auto-start a hidden document after %s',
		async (action) => {
			const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
			const { coordinator, send } = harness({
				sites: {
					'http://localhost:3000': { sourceLanguage: 'en', targetLanguage: 'es' },
				},
			});
			coordinator.start();
			await coordinator.state();
			await coordinator.command({ action });

			hidden.mockReturnValue('visible');
			document.dispatchEvent(new Event('visibilitychange'));
			await coordinator.state();

			expect(send.mock.calls.map(([type]) => type)).not.toContain('translation.page.start');
			coordinator.dispose();
		},
	);

	it.each(['cancel', 'complete'] as const)(
		'keeps the active download pair after changing the site preference (%s)',
		async (action) => {
			vi.useFakeTimers();
			const { coordinator, send, complete } = harness({
				pairs: [
					{ sourceLanguage: 'en', targetLanguage: 'es' },
					{ sourceLanguage: 'en', targetLanguage: 'de' },
				],
			});
			await coordinator.command({
				action: 'translate',
				sourceLanguage: 'en',
				targetLanguage: 'es',
			});
			await vi.advanceTimersByTimeAsync(0);
			await coordinator.command({
				action: 'setAutoTranslate',
				enabled: true,
				sourceLanguage: 'en',
				targetLanguage: 'de',
			});

			if (action === 'cancel') {
				const cancelled = coordinator.command({ action: 'cancel' });
				await vi.advanceTimersByTimeAsync(1_000);
				await cancelled;

				expect(send).toHaveBeenCalledWith('translation.page.cancelDownload', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
					sessionId: 'document',
				});
			} else {
				complete();
				await vi.advanceTimersByTimeAsync(1_250);

				expect(send).toHaveBeenCalledWith('translation.page.downloadStatus', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
					operationIds: ['op'],
					sessionId: 'document',
				});
				expect(send).toHaveBeenLastCalledWith('translation.page.start', {
					sourceLanguage: 'en',
					targetLanguage: 'es',
					sessionId: 'document',
				});
			}

			expect((await coordinator.state()).targetLanguage).toBe('de');
			coordinator.dispose();
		},
	);

	it('waits for a hidden tab to become visible before auto-starting', async () => {
		const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		const { coordinator, send } = harness({
			sites: {
				'http://localhost:3000': { sourceLanguage: 'en', targetLanguage: 'es' },
			},
		});
		coordinator.start();
		await vi.waitFor(() => expect(send).toHaveBeenCalledWith('catalog.languages', {}));
		await Promise.resolve();

		expect(send.mock.calls.map(([type]) => type)).not.toContain('translation.page.start');
		hidden.mockReturnValue('visible');
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() =>
			expect(send.mock.calls.map(([type]) => type)).toContain('translation.page.start'),
		);
		coordinator.dispose();
	});
});
