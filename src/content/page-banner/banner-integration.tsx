import type { ContentController } from '@/content/content-controller';
import type { PageStateSnapshot } from '@/shared/messaging';
import {
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
	getLanguageInfo,
	pairKey,
} from '@/shared/languages';
import type { LanguageOption, LanguagePair } from '@/shared/languages';
import type {
	CatalogLanguagesResult,
	CatalogPairStatus,
	OperationStatus,
	TranslationPageDownloadStatusResult,
} from '@/shared/messaging';
import { describeTranslationError } from '@/shared/translation-errors';
import type {
	PageBannerPhase,
	PageBannerStatusTone,
	SiteBannerSnoozeDuration,
} from '@/widgets/page-banner';

import { resolveAutoShowPair, resolveManualPair } from './auto-show';
import { BannerRuntime } from './banner-runtime';
import type { BannerRuntimeActions } from './banner-runtime';
import { createBannerViewStore } from './banner-view-store';
import type { BannerPillState, BannerViewStore } from './banner-view-store';
import { mountPageBanner } from './mount-page-banner';
import type { PageBannerMount } from './mount-page-banner';
import type { BannerPreferencesStore } from './preferences-store';

export type BannerStartMode = 'automatic' | 'manual';

export type BannerIntegration = {
	initializeAutoShow: () => Promise<void>;
	reveal: () => Promise<boolean>;
	teardown: () => Promise<{
		disposed: boolean;
		restoration: 'restored' | 'partial' | 'failed';
	}>;
	dispose: () => void;
};

type Intent = {
	id: number;
	sourceLanguage: string;
	targetLanguage: string;
	active: boolean;
};

const STATE_POLL_INTERVAL_MS = 500;
const DOWNLOAD_POLL_INTERVAL_MS = 1000;
const PREPARE_RETRY_MS = 250;
const PREPARE_RETRIES = 3;
const PILL_LIFETIME_MS = 5200;
const PILL_EXIT_MS = 220;
const RESTORED_STATUS_MESSAGE = 'Original page restored.';
const EMPTY_PREFERENCES = { neverTranslateLanguages: [], siteSnoozes: {} };

const TERMINAL_OPERATION_STATUSES: ReadonlySet<OperationStatus> = new Set([
	'completed',
	'failed',
	'cancelled',
	'interrupted',
]);

const FAILED_OPERATION_STATUSES: ReadonlySet<OperationStatus> = new Set([
	'failed',
	'cancelled',
	'interrupted',
]);

function readDeclaredLanguage(): string | null {
	const declared = document.documentElement.lang.trim();

	return declared === '' ? null : declared;
}

function readBrowserLanguage(): string | null {
	try {
		return browser.i18n.getUILanguage() || null;
	} catch {
		return navigator.language || null;
	}
}

function readOrigin(): string {
	try {
		return new URL(location.href).origin;
	} catch {
		return '';
	}
}

function withCurrent(options: readonly LanguageOption[], value: string | null): LanguageOption[] {
	if (value === null || value === '' || options.some((option) => option.value === value)) {
		return [...options];
	}

	return [...options, { value, label: getLanguageInfo(value).name }];
}

function hasPair(pairs: readonly LanguagePair[], source: string, target: string): boolean {
	return pairs.some((pair) => pair.sourceLanguage === source && pair.targetLanguage === target);
}

export function createBannerIntegration(deps: {
	send: ContentController['send'];
	runtime: {
		snapshot: () => PageStateSnapshot;
		refresh?: () => Promise<void>;
		stop: () => void | Promise<void>;
		restore: () => { restored: boolean } | Promise<{ restored: boolean }>;
		dispose: () => void;
	};
	preferences: BannerPreferencesStore;
	sessionId: string;
	mode: BannerStartMode;
	onDisposed?: () => void;
}): BannerIntegration {
	let disposed = false;
	let revoked = false;
	const mode = deps.mode;
	let manualReveal = false;
	let mount: PageBannerMount | null = null;
	let view: BannerViewStore | null = null;
	let pairs: LanguagePair[] = [];
	let catalogPromise: Promise<CatalogLanguagesResult> | null = null;
	let sourceLanguage = '';
	let targetLanguage = '';
	let pairStatuses: Record<string, CatalogPairStatus> = {};
	let pairStatusesRevision = 0;
	let pairStatusesRequest: Promise<void> | null = null;
	let localPhase: 'none' | 'preparing' | 'downloading' = 'none';
	let forcedPhase: PageBannerPhase | null = null;
	let overrideMessage: string | null = null;
	let overrideTone: PageBannerStatusTone = 'normal';
	let intent: Intent | null = null;
	let nextIntentId = 0;
	let startInFlight = false;
	let downloadTimer: number | null = null;
	let downloadPollBusy = false;
	let stateTimer: number | null = null;
	let statePolling = false;
	let pill: BannerPillState | null = null;
	let pillTimer: number | null = null;
	let pillCloseTimer: number | null = null;
	let lastSnapshotSignature = '';
	let lastViewSignature = '';
	// Bumped every time the banner is (re)shown for a fresh interaction, so an
	// async preference completion from a previous interaction can detect that
	// it went stale and leave the current UI alone.
	let uiGeneration = 0;

	const actions: BannerRuntimeActions = {
		onDetectedLanguageChange: changeSourceLanguage,
		onUserLanguageChange: changeTargetLanguage,
		onTranslate: beginTranslate,
		onCancel: cancelTranslation,
		onRestore: restorePage,
		onRetry: beginTranslate,
		onClose: closeBanner,
		onNeverTranslateLanguage: neverTranslateLanguage,
		onDontShowForSite: dontShowForSite,
		onLanguagePickerOpen: requestPairStatuses,
	};

	const buildViewState = () => {
		const snapshot = deps.runtime.snapshot();
		const supported = hasPair(pairs, sourceLanguage, targetLanguage);
		let phase: PageBannerPhase;
		let statusMessage = overrideMessage;
		let statusTone = overrideTone;

		if (localPhase !== 'none') {
			phase = localPhase;
			statusMessage = localPhase === 'downloading' ? 'Downloading the translation model…' : null;
			statusTone = 'normal';
		} else if (forcedPhase !== null) {
			phase = forcedPhase;
		} else {
			phase = phaseFromSnapshot(snapshot);

			if (phase === 'error') {
				statusMessage =
					overrideMessage ??
					(snapshot.error !== null
						? describeTranslationError(snapshot.error)
						: 'Translation failed. Try again.');
				statusTone = 'error';
			} else if (phase === 'partial' && snapshot.state === 'idle') {
				statusMessage = overrideMessage;
			} else if (phase === 'ready' && !supported && statusMessage === null) {
				statusMessage = 'This language pair is not available.';
				statusTone = 'warning';
			}
		}

		const busy = phase === 'preparing' || phase === 'downloading' || phase === 'translating';
		let pillState: BannerPillState | null = pill;

		if (busy) {
			const translatingProgress =
				phase === 'translating' ? snapshot.progress?.percentage : undefined;

			pillState = {
				message: phase === 'downloading' ? 'Downloading the translation model…' : 'Translating…',
				kind: 'progress',
				closing: false,
				...(translatingProgress === undefined ? {} : { progress: translatingProgress }),
			};
		}

		const statusHidden =
			busy || phase === 'translated' || (phase === 'partial' && statusMessage === null);

		return {
			phase,
			statusMessage: statusHidden ? null : statusMessage,
			statusTone,
			statusHidden,
			pill: pillState,
			sourceLanguage,
			targetLanguage,
			sourceOptions: withCurrent(buildSourceLanguageOptions(pairs), sourceLanguage),
			targetOptions: withCurrent(buildTargetLanguageOptions(pairs, sourceLanguage), targetLanguage),
			pairStatuses,
			pairSupported: supported,
		};
	};

	const syncView = () => {
		if (view === null) {
			return;
		}

		const next = buildViewState();
		const signature = [
			next.phase,
			next.statusMessage ?? '',
			next.statusTone,
			next.pill === null
				? ''
				: `${next.pill.kind}|${next.pill.message}|${String(next.pill.closing)}|${next.pill.progress ?? ''}`,
			next.sourceLanguage,
			next.targetLanguage,
			next.pairSupported,
			next.sourceOptions.map((option) => option.value).join(','),
			next.targetOptions.map((option) => option.value).join(','),
			String(pairStatusesRevision),
		].join('|');

		if (signature === lastViewSignature) {
			return;
		}

		lastViewSignature = signature;
		view.update(next);
	};

	function clearPillTimers(): void {
		if (pillTimer !== null) {
			window.clearTimeout(pillTimer);
			pillTimer = null;
		}

		if (pillCloseTimer !== null) {
			window.clearTimeout(pillCloseTimer);
			pillCloseTimer = null;
		}
	}

	function clearPill(): void {
		clearPillTimers();

		if (pill !== null) {
			pill = null;
			syncView();
		}
	}

	function showPill(message: string, kind: BannerPillState['kind']): void {
		clearPillTimers();
		pill = { message, kind, closing: false };
		syncView();

		pillTimer = window.setTimeout(() => {
			pillTimer = null;

			if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true) {
				pill = null;
				syncView();

				return;
			}

			pill = pill === null ? null : { ...pill, closing: true };
			syncView();

			pillCloseTimer = window.setTimeout(() => {
				pillCloseTimer = null;
				pill = null;
				syncView();
			}, PILL_EXIT_MS);
		}, PILL_LIFETIME_MS);
	}

	function requestPairStatuses(): void {
		if (pairStatusesRequest !== null) {
			return;
		}

		pairStatusesRequest = deps
			.send('catalog.pairStatuses', {})
			.then((result) => {
				pairStatuses = Object.fromEntries(
					result.statuses.map((status) => [
						pairKey(status.sourceLanguage, status.targetLanguage),
						status,
					]),
				);
				pairStatusesRevision += 1;
				syncView();
			})
			.catch(() => undefined)
			.finally(() => {
				pairStatusesRequest = null;
			});
	}

	const startStatePolling = () => {
		if (stateTimer !== null) {
			return;
		}

		stateTimer = window.setInterval(() => {
			if (statePolling) return;
			statePolling = true;
			void Promise.resolve(deps.runtime.refresh?.())
				.then(() => {
					if (disposed) return;
					const snapshot = deps.runtime.snapshot();
					const signature = [
						snapshot.state,
						snapshot.counts.applied,
						snapshot.counts.failed,
						snapshot.counts.skipped,
						snapshot.counts.deferred,
						snapshot.progress?.percentage ?? -1,
						snapshot.error?.code ?? '',
						String(snapshot.hasAppliedContent),
					].join('|');

					if (signature === lastSnapshotSignature) {
						return;
					}

					lastSnapshotSignature = signature;
					syncView();
				})
				.catch(() => undefined)
				.finally(() => {
					statePolling = false;
				});
		}, STATE_POLL_INTERVAL_MS);
	};

	const ensureMounted = (): PageBannerMount | null => {
		if (mount !== null && mount.isConnected()) {
			return mount;
		}

		// The page may have removed the host element: every remount needs a
		// fresh view store rendered by the new React root, or updates keep
		// flowing into the detached one.
		view = createBannerViewStore(buildViewState());
		lastViewSignature = '';

		try {
			mount = mountPageBanner({
				initialVisible: true,
				render: (visibility, overlayTarget) => (
					<BannerRuntime
						visibility={visibility}
						view={view!}
						actions={actions}
						overlayTarget={overlayTarget}
					/>
				),
			});
		} catch {
			view = null;

			return null;
		}

		startStatePolling();
		syncView();

		return mount;
	};

	const clearDownloadTimer = () => {
		if (downloadTimer !== null) {
			window.clearInterval(downloadTimer);
			downloadTimer = null;
		}
	};

	const clearStateTimer = () => {
		if (stateTimer !== null) {
			window.clearInterval(stateTimer);
			stateTimer = null;
		}
	};

	const deactivateIntent = () => {
		if (intent !== null) {
			intent.active = false;
		}

		intent = null;
		clearDownloadTimer();
	};

	const isIntentActive = (candidate: Intent): boolean =>
		!disposed &&
		!revoked &&
		intent === candidate &&
		candidate.active &&
		candidate.sourceLanguage === sourceLanguage &&
		candidate.targetLanguage === targetLanguage;

	const setPair = (source: string, target: string) => {
		sourceLanguage = source;
		targetLanguage = target;
	};

	const initializeAutoShow = async (): Promise<void> => {
		if (disposed || revoked || mode === 'manual') {
			return;
		}

		const declaredLanguage = readDeclaredLanguage();

		if (declaredLanguage === null) {
			return;
		}

		const browserLanguage = readBrowserLanguage();

		if (browserLanguage === null) {
			return;
		}

		const preferences = await deps.preferences.load().catch(() => EMPTY_PREFERENCES);

		if (manualReveal || disposed) {
			return;
		}

		let catalog: CatalogLanguagesResult;

		try {
			catalog = await loadCatalog();
		} catch {
			return;
		}

		if (manualReveal || disposed) {
			return;
		}

		pairs = catalog.pairs;

		const [storedTargetLanguage, defaultTargetLanguage] = await Promise.all([
			deps.preferences.readStoredTargetLanguage().catch(() => null),
			deps.preferences.readStoredDefaultTargetLanguage().catch(() => null),
		]);

		if (manualReveal || disposed) {
			return;
		}

		const pair = resolveAutoShowPair({
			declaredLanguage,
			browserLanguage,
			storedTargetLanguage,
			defaultTargetLanguage,
			pairs,
			preferences,
			origin: readOrigin(),
			now: Date.now(),
		});

		if (pair === null) {
			return;
		}

		setPair(pair.sourceLanguage, pair.targetLanguage);

		const mounted = ensureMounted();

		if (mounted === null) {
			return;
		}

		clearPill();
		uiGeneration += 1;
		mounted.show();
		syncView();
	};

	const reveal = async (): Promise<boolean> => {
		if (disposed || revoked) {
			return false;
		}

		manualReveal = true;

		if (mount !== null && mount.isConnected()) {
			clearPill();
			uiGeneration += 1;
			mount.show();
			syncView();

			return true;
		}

		// The page removed the host element: drop the dead mount so the
		// catalog path below builds a fresh one with a fresh view store.
		mount = null;

		try {
			const catalog = await loadCatalog();

			if (disposed) {
				return false;
			}

			pairs = catalog.pairs;
			const [storedTargetLanguage, defaultTargetLanguage] = await Promise.all([
				deps.preferences.readStoredTargetLanguage().catch(() => null),
				deps.preferences.readStoredDefaultTargetLanguage().catch(() => null),
			]);
			const pair = resolveManualPair({
				declaredLanguage: readDeclaredLanguage(),
				browserLanguage: readBrowserLanguage(),
				storedTargetLanguage,
				defaultTargetLanguage,
				pairs,
			});

			if (pair === null) {
				return false;
			}

			setPair(pair.sourceLanguage, pair.targetLanguage);

			const mounted = ensureMounted();

			if (mounted === null) {
				return false;
			}

			clearPill();
			uiGeneration += 1;
			mounted.show();
			syncView();

			return true;
		} catch {
			return false;
		}
	};

	async function loadCatalog(): Promise<CatalogLanguagesResult> {
		if (catalogPromise === null) {
			catalogPromise = deps.send('catalog.languages', {}).catch((error) => {
				catalogPromise = null;
				throw error;
			});
		}

		return catalogPromise;
	}

	function beginTranslate(): void {
		if (disposed || revoked || localPhase !== 'none' || startInFlight) {
			return;
		}

		if (!hasPair(pairs, sourceLanguage, targetLanguage)) {
			forcedPhase = null;
			overrideMessage = 'This language pair is not available.';
			overrideTone = 'warning';
			syncView();

			return;
		}

		deactivateIntent();
		const nextIntent: Intent = {
			id: ++nextIntentId,
			sourceLanguage,
			targetLanguage,
			active: true,
		};

		intent = nextIntent;
		forcedPhase = null;
		overrideMessage = null;
		overrideTone = 'normal';
		void runStart(nextIntent);
	}

	const runStart = async (currentIntent: Intent): Promise<void> => {
		if (startInFlight || disposed) {
			return;
		}

		startInFlight = true;
		localPhase = 'preparing';
		syncView();

		try {
			const result = await deps.send('translation.page.start', {
				sourceLanguage: currentIntent.sourceLanguage,
				targetLanguage: currentIntent.targetLanguage,
				sessionId: deps.sessionId,
			});

			if (!isIntentActive(currentIntent)) {
				if (result.started) {
					await cancelPage(currentIntent);
				}

				startInFlight = false;
				localPhase = 'none';
				syncView();

				return;
			}

			if (result.started) {
				await deps.runtime.refresh?.();
				startInFlight = false;
				localPhase = 'none';
				overrideMessage = null;
				overrideTone = 'normal';
				intent = null;
				syncView();

				return;
			}

			if (result.missingModels !== undefined && result.missingModels.length > 0) {
				startInFlight = false;
				await startDownloads(currentIntent);

				return;
			}

			startInFlight = false;
			localPhase = 'none';
			forcedPhase = 'error';
			overrideMessage = 'Translation failed. Try again.';
			overrideTone = 'error';
			deactivateIntent();
			syncView();
		} catch (error) {
			startInFlight = false;
			localPhase = 'none';
			forcedPhase = 'error';
			overrideMessage = describeTranslationError(error);
			overrideTone = 'error';
			deactivateIntent();
			syncView();
		}
	};

	const startDownloads = async (currentIntent: Intent): Promise<void> => {
		localPhase = 'downloading';
		overrideMessage = null;
		overrideTone = 'normal';
		syncView();

		let download;

		try {
			download = await deps.send('translation.page.download', {
				sourceLanguage: currentIntent.sourceLanguage,
				targetLanguage: currentIntent.targetLanguage,
				sessionId: deps.sessionId,
			});
		} catch (error) {
			localPhase = 'none';
			forcedPhase = 'error';
			overrideMessage = describeTranslationError(error);
			overrideTone = 'error';
			deactivateIntent();
			syncView();

			return;
		}

		if (!isIntentActive(currentIntent)) {
			localPhase = 'none';
			syncView();

			return;
		}

		const operationIds = download.models.map((model) => model.operationId);

		if (operationIds.length === 0) {
			await finishDownloads(currentIntent);

			return;
		}

		let consecutiveFailures = 0;

		const pollDownloads = async (): Promise<void> => {
			if (!isIntentActive(currentIntent)) {
				clearDownloadTimer();
				localPhase = 'none';
				syncView();

				return;
			}

			let status: TranslationPageDownloadStatusResult;

			try {
				status = await deps.send('translation.page.downloadStatus', {
					sourceLanguage: currentIntent.sourceLanguage,
					targetLanguage: currentIntent.targetLanguage,
					operationIds,
					sessionId: deps.sessionId,
				});
				consecutiveFailures = 0;
			} catch {
				consecutiveFailures += 1;

				if (consecutiveFailures >= 10) {
					clearDownloadTimer();
					localPhase = 'none';
					forcedPhase = 'error';
					overrideMessage = 'The translation model download failed. Try again.';
					overrideTone = 'error';
					deactivateIntent();
					syncView();
				}

				return;
			}

			if (!isIntentActive(currentIntent)) {
				clearDownloadTimer();
				localPhase = 'none';
				syncView();

				return;
			}

			if (status.operations.some((operation) => FAILED_OPERATION_STATUSES.has(operation.status))) {
				clearDownloadTimer();
				localPhase = 'none';
				forcedPhase = 'error';
				overrideMessage = 'The translation model download failed. Try again.';
				overrideTone = 'error';
				deactivateIntent();
				syncView();

				return;
			}

			if (
				status.operations.every((operation) => TERMINAL_OPERATION_STATUSES.has(operation.status))
			) {
				clearDownloadTimer();
				await finishDownloads(currentIntent);
			}
		};

		downloadTimer = window.setInterval(() => {
			if (downloadPollBusy) {
				return;
			}

			downloadPollBusy = true;
			void pollDownloads()
				.catch(() => undefined)
				.finally(() => {
					downloadPollBusy = false;
				});
		}, DOWNLOAD_POLL_INTERVAL_MS);
	};

	const finishDownloads = async (currentIntent: Intent): Promise<void> => {
		for (let attempt = 0; attempt < PREPARE_RETRIES; attempt += 1) {
			if (!isIntentActive(currentIntent)) {
				return;
			}

			let missing = 0;

			try {
				const prepared = await deps.send('translation.page.prepare', {
					sourceLanguage: currentIntent.sourceLanguage,
					targetLanguage: currentIntent.targetLanguage,
					sessionId: deps.sessionId,
				});

				missing = prepared.missingModels?.length ?? 0;
			} catch (error) {
				localPhase = 'none';
				forcedPhase = 'error';
				overrideMessage = describeTranslationError(error);
				overrideTone = 'error';
				deactivateIntent();
				syncView();

				return;
			}

			if (missing === 0) {
				if (!isIntentActive(currentIntent)) {
					return;
				}

				requestPairStatuses();
				await runStart(currentIntent);

				return;
			}

			await new Promise((resolve) => window.setTimeout(resolve, PREPARE_RETRY_MS));
		}

		localPhase = 'none';
		forcedPhase = 'error';
		overrideMessage = 'The translation model download failed. Try again.';
		overrideTone = 'error';
		deactivateIntent();
		syncView();
	};

	const cancelPage = async (currentIntent: Intent): Promise<void> => {
		await deps
			.send('translation.page.cancel', { sessionId: deps.sessionId })
			.catch(() => undefined);

		if (intent === currentIntent) {
			deactivateIntent();
		}
	};

	async function cancelTranslation(): Promise<void> {
		cancelIntentDownload();
		deactivateIntent();
		localPhase = 'none';
		forcedPhase = null;
		overrideMessage = null;
		overrideTone = 'normal';
		try {
			await deps.runtime.stop();
		} catch (error) {
			forcedPhase = 'error';
			overrideMessage = describeTranslationError(error);
			overrideTone = 'error';
		}
		syncView();
	}

	async function restorePage(): Promise<void> {
		if (startInFlight || localPhase !== 'none') {
			return;
		}

		startInFlight = true;
		forcedPhase = 'restoring';
		syncView();

		try {
			const result = await deps.runtime.restore();

			forcedPhase = null;
			overrideMessage = result.restored ? null : 'Some parts of the page could not be restored.';
			overrideTone = result.restored ? 'normal' : 'warning';
			syncView();

			if (result.restored) {
				showPill(RESTORED_STATUS_MESSAGE, 'success');
			}

			if (revoked && result.restored) {
				disposeAll();
			}
		} catch (error) {
			forcedPhase = 'error';
			overrideMessage = describeTranslationError(error);
			overrideTone = 'error';
			syncView();
		} finally {
			startInFlight = false;
		}
	}

	const cancelIntentDownload = () => {
		if (localPhase !== 'downloading' || intent === null) {
			return;
		}

		void deps
			.send('translation.page.cancelDownload', {
				sourceLanguage: intent.sourceLanguage,
				targetLanguage: intent.targetLanguage,
			})
			.catch(() => undefined);
	};

	const hideThenShowPill = (message: string) => {
		const mounted = mount;

		if (mounted === null || !mounted.isConnected()) {
			showPill(message, 'info');

			return;
		}

		mounted.hide();
		mounted.whenHidden(() => {
			if (!disposed) {
				showPill(message, 'info');
			}
		});
	};

	function closeBanner(): void {
		cancelIntentDownload();

		if (intent !== null && !startInFlight) {
			deactivateIntent();
			localPhase = 'none';
			syncView();
		} else if (startInFlight) {
			if (intent !== null) {
				intent.active = false;
			}

			clearDownloadTimer();
		}

		mount?.hide();
	}

	function changeSourceLanguage(value: string): void {
		if (localPhase !== 'none' || startInFlight) {
			return;
		}

		deactivateIntent();
		sourceLanguage = value;
		forcedPhase = null;
		overrideMessage = null;
		overrideTone = 'normal';

		if (!hasPair(pairs, sourceLanguage, targetLanguage)) {
			const targets = buildTargetLanguageOptions(pairs, sourceLanguage);

			if (targets.length > 0) {
				targetLanguage = targets[0]!.value;
			}
		}

		syncView();
	}

	function changeTargetLanguage(value: string): void {
		if (localPhase !== 'none' || startInFlight) {
			return;
		}

		deactivateIntent();
		targetLanguage = value;
		forcedPhase = null;
		overrideMessage = null;
		overrideTone = 'normal';
		syncView();
	}

	function neverTranslateLanguage(): void {
		const language = sourceLanguage;
		const generation = uiGeneration;

		void (async () => {
			try {
				await deps.preferences.saveNeverTranslateLanguage(language);

				if (disposed || uiGeneration !== generation) {
					return;
				}

				deactivateIntent();
				localPhase = 'none';
				hideThenShowPill(`Never translate ${getLanguageInfo(language).name}.`);
				syncView();
			} catch {
				if (disposed) {
					return;
				}

				overrideMessage = 'Couldn’t save this preference.';
				overrideTone = 'error';
				syncView();
			}
		})();
	}

	function dontShowForSite(duration: SiteBannerSnoozeDuration): void {
		const origin = readOrigin();
		const generation = uiGeneration;

		void (async () => {
			if (origin === '') {
				overrideMessage = 'Couldn’t save this preference.';
				overrideTone = 'error';
				syncView();

				return;
			}

			try {
				await deps.preferences.saveSiteSnooze(origin, duration);

				if (disposed || uiGeneration !== generation) {
					return;
				}

				deactivateIntent();
				localPhase = 'none';
				hideThenShowPill('Hidden for this site.');
				syncView();
			} catch {
				if (disposed) {
					return;
				}

				overrideMessage = 'Couldn’t save this preference.';
				overrideTone = 'error';
				syncView();
			}
		})();
	}

	const disposeAll = () => {
		if (disposed) {
			return;
		}

		disposed = true;
		deactivateIntent();
		clearStateTimer();
		clearPillTimers();

		pill = null;
		mount?.dispose();
		mount = null;
		view?.dispose();
		view = null;
		deps.runtime.dispose();
		deps.onDisposed?.();
	};

	const teardown = async (): Promise<{
		disposed: boolean;
		restoration: 'restored' | 'partial' | 'failed';
	}> => {
		if (disposed) {
			return { disposed: true, restoration: 'restored' };
		}

		revoked = true;
		deactivateIntent();
		localPhase = 'none';
		clearDownloadTimer();
		clearStateTimer();
		clearPillTimers();
		pill = null;

		forcedPhase = null;

		try {
			await deps.runtime.stop();
		} catch {
			// Stopping is best effort; restore still runs.
		}

		let restoration: 'restored' | 'partial' | 'failed';

		try {
			const result = await deps.runtime.restore();

			if (result.restored) {
				restoration = 'restored';
				disposeAll();

				return { disposed: true, restoration };
			}

			restoration = 'partial';
		} catch {
			restoration = 'failed';
		}

		overrideMessage = 'Some parts of the page could not be restored.';
		overrideTone = 'warning';
		startStatePolling();
		syncView();

		return { disposed: false, restoration };
	};

	return { initializeAutoShow, reveal, teardown, dispose: disposeAll };
}

function phaseFromSnapshot(snapshot: {
	state: string;
	hasAppliedContent: boolean;
}): PageBannerPhase {
	switch (snapshot.state) {
		case 'translating':
			return 'translating';
		case 'restoring':
			return 'restoring';
		case 'translated':
			return 'translated';
		case 'partially_translated':
			return 'partial';
		case 'error':
			return 'error';
		default:
			return snapshot.hasAppliedContent ? 'partial' : 'ready';
	}
}
