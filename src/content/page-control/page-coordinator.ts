import type { ContentController } from '@/content/content-controller';
import type { TabTranslationControls } from './tab-translation-controls';
import type { LanguagePair } from '@/shared/languages';
import type {
	PageControlCommand,
	PageControlState,
	PageControlPhase,
	UiPageTeardownResult,
} from '@/shared/messaging';
import { createProtocolError } from '@/shared/messaging';
import { protocolMessage } from '@/shared/i18n/protocol-messages';
import type { LocalizedMessage } from '@/shared/i18n/protocol-messages';
import { translationErrorMessage } from '@/shared/translation-errors';
import { DEFAULT_URL_CHANGE_EVENT_NAME } from '@/content/page-translation/controller/mutation-handler';
import { resolveAutoShowPair, resolveManualPair } from './auto-show';
import { resolveSiteAutoTranslatePair } from '@/shared/site-auto-translate';
import type { BannerPreferencesStore } from '@/shared/page-preferences-store';

export type PageCoordinator = {
	start: () => void;
	state: () => Promise<PageControlState>;
	command: (command: PageControlCommand) => Promise<PageControlState>;
	teardown: () => Promise<UiPageTeardownResult>;
	dispose: () => void;
};

export function createPageCoordinator(deps: {
	send: ContentController['send'];
	runtime: TabTranslationControls;
	preferences: BannerPreferencesStore;
	sessionId: string;
	onDisposed: () => void;
}): PageCoordinator {
	let disposed = false;
	let revoked = false;
	let generation = 0;
	let phase: 'preparing' | 'downloading' | null = null;
	let message: LocalizedMessage | null = null;
	let failed = false;
	let sourceLanguage = '';
	let targetLanguage = '';
	let pairs: LanguagePair[] = [];
	let defaultSourceLanguage: string | null = null;
	let autoTranslate = false;
	let siteAutoTranslateDisabled = false;
	let sitePreferenceRevision = 0;
	let initialization: Promise<void> | null = null;
	let running: Promise<void> | null = null;
	let started = false;
	let waitingForVisibility = false;
	let downloadPair: LanguagePair | null = null;
	let intentUrl = location.href;
	const declaredLanguage = document.documentElement.lang.trim() || null;
	const origin = location.origin;

	const initialize = async () => {
		if (!initialization) {
			initialization = (async () => {
				const [catalog, storedTargetLanguage, defaultTargetLanguage, defaultSource, sites] =
					await Promise.all([
						deps.send('catalog.languages', {}),
						deps.preferences.readStoredTargetLanguage(),
						deps.preferences.readStoredDefaultTargetLanguage(),
						deps.preferences.readStoredDefaultSourceLanguage(),
						deps.preferences.readSiteAutoTranslateSites(),
					]);
				pairs = catalog.pairs;
				defaultSourceLanguage = defaultSource;

				const pair = resolveManualPair({
					declaredLanguage,
					browserLanguage: browser.i18n.getUILanguage(),
					storedTargetLanguage,
					defaultTargetLanguage,
					defaultSourceLanguage: defaultSource,
					pairs,
				});

				if (!pair) {
					throw createProtocolError(
						'UNSUPPORTED_LANGUAGE_PAIR',
						'No translation languages are available.',
					);
				}

				sourceLanguage = pair.sourceLanguage;
				targetLanguage = pair.targetLanguage;

				// A site the user opted out of keeps its null entry; only a
				// remembered pair makes later documents translate on their own.
				const remembered = sites[origin];

				if (remembered === null) {
					siteAutoTranslateDisabled = true;
				} else if (remembered !== undefined) {
					const sitePair = resolveSiteAutoTranslatePair({
						declaredLanguage,
						pairs,
						preference: remembered,
						defaultSourceLanguage: defaultSource,
					});

					if (sitePair) {
						autoTranslate = true;
						sourceLanguage = sitePair.sourceLanguage;
						targetLanguage = sitePair.targetLanguage;
					}
				}
			})().catch((error: unknown) => {
				initialization = null;
				throw error;
			});
		}

		await initialization;
	};

	const current = (token: number) =>
		!disposed && !revoked && token === generation && intentUrl === location.href;

	const state = async (): Promise<PageControlState> => {
		await initialize();
		await deps.runtime.refresh();
		const snapshot = deps.runtime.snapshot();
		const preferences = await deps.preferences.load();
		const automaticPair = resolveAutoShowPair({
			declaredLanguage,
			browserLanguage: browser.i18n.getUILanguage(),
			storedTargetLanguage: targetLanguage,
			defaultTargetLanguage: null,
			defaultSourceLanguage,
			pairs,
			preferences,
			origin,
			now: Date.now(),
		});
		let snapshotPhase: PageControlPhase;

		switch (snapshot.state) {
			case 'translating':
				snapshotPhase = 'translating';
				break;
			case 'restoring':
				snapshotPhase = 'restoring';
				break;
			case 'translated':
				snapshotPhase = 'translated';
				break;
			case 'partially_translated':
				snapshotPhase = 'partial';
				break;
			case 'error':
				snapshotPhase = 'error';
				break;
			default:
				snapshotPhase = snapshot.hasAppliedContent ? 'partial' : 'ready';
		}

		return {
			sessionId: deps.sessionId,
			origin,
			declaredLanguage,
			sourceLanguage,
			targetLanguage,
			phase: phase ?? (failed ? 'error' : snapshotPhase),
			message: message ?? (snapshot.error ? translationErrorMessage(snapshot.error) : null),
			snapshot,
			autoEligible: automaticPair !== null && !autoTranslate && !revoked,
			autoTranslate,
			revoked,
		};
	};

	const cancelDownload = async () => {
		if (!downloadPair) {
			return;
		}

		await deps.send('translation.page.cancelDownload', {
			...downloadPair,
			sessionId: deps.sessionId,
		});
	};

	const translate = async (token: number, pair: LanguagePair) => {
		const { sourceLanguage, targetLanguage } = pair;

		try {
			for (let attempt = 0; attempt < 4 && current(token); attempt += 1) {
				phase = 'preparing';
				const result = await deps.send('translation.page.start', {
					sourceLanguage,
					targetLanguage,
					sessionId: deps.sessionId,
				});

				if (!current(token)) {
					if (result.started && !disposed) {
						await deps.runtime.stop();
					}
					return;
				}

				if (result.started) {
					downloadPair = null;
					return;
				}
				if (!result.missingModels?.length) {
					throw new Error('Page translation was not started.');
				}

				phase = 'downloading';
				downloadPair = pair;
				const download = await deps.send('translation.page.download', {
					sourceLanguage,
					targetLanguage,
					sessionId: deps.sessionId,
				});

				if (!current(token)) {
					await cancelDownload();
					return;
				}

				let failures = 0;
				let completed = download.models.length === 0;

				while (current(token) && !completed) {
					await new Promise<void>((resolve) => window.setTimeout(resolve, 1000));
					if (!current(token)) {
						return;
					}

					try {
						const result = await deps.send('translation.page.downloadStatus', {
							sourceLanguage,
							targetLanguage,
							operationIds: download.models.map((model) => model.operationId),
							sessionId: deps.sessionId,
						});
						failures = 0;

						if (
							result.operations.some((operation) =>
								['failed', 'cancelled', 'interrupted'].includes(operation.status),
							)
						) {
							throw createProtocolError(
								'MODEL_DOWNLOAD_FAILED',
								'The translation download failed. Try again.',
							);
						}

						completed = result.operations.every((operation) => operation.status === 'completed');
					} catch (error) {
						failures += 1;
						if (
							failures >= 3 ||
							(typeof error === 'object' &&
								error !== null &&
								'code' in error &&
								error.code === 'MODEL_DOWNLOAD_FAILED')
						) {
							throw error;
						}
					}
				}

				if (current(token)) {
					await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
				}
			}

			if (current(token)) {
				throw new Error('Translation resources are not ready.');
			}
		} catch (error) {
			if (current(token)) {
				failed = true;
				message = translationErrorMessage(error);
			}
		} finally {
			if (token === generation) {
				phase = null;
			}
			if (intentUrl !== location.href || !current(token)) {
				await cancelDownload().catch(() => undefined);
			}
		}
	};

	const beginTranslation = (token: number) => {
		stopWaitingForVisibility();
		started = true;
		intentUrl = location.href;
		phase = 'preparing';
		running = translate(token, { sourceLanguage, targetLanguage }).finally(() => {
			running = null;
		});
	};

	const stopWaitingForVisibility = () => {
		if (!waitingForVisibility) {
			return;
		}

		waitingForVisibility = false;
		document.removeEventListener('visibilitychange', onVisibilityChange);
	};

	const onVisibilityChange = () => {
		if (document.visibilityState === 'visible') {
			autoStart();
		}
	};

	// A remembered site pair translates the document without any popup. A
	// hidden tab waits for its first activation so a session restore does not
	// queue a translation for every restored tab at once.
	const autoStart = () => {
		if (disposed || revoked || started || !autoTranslate) {
			return;
		}

		if (document.visibilityState === 'hidden') {
			if (!waitingForVisibility) {
				waitingForVisibility = true;
				document.addEventListener('visibilitychange', onVisibilityChange);
			}

			return;
		}

		stopWaitingForVisibility();

		if (deps.runtime.snapshot().hasAppliedContent) {
			started = true;

			return;
		}

		beginTranslation(++generation);
	};

	const command = async (input: PageControlCommand): Promise<PageControlState> => {
		await initialize();

		if (disposed || (revoked && input.action !== 'restore')) {
			throw createProtocolError('STALE_DOCUMENT_SESSION', 'The page is no longer available.');
		}

		if (input.action === 'translate') {
			if (running || deps.runtime.snapshot().state === 'translating') {
				return state();
			}
			if (
				!pairs.some(
					(pair) =>
						pair.sourceLanguage === input.sourceLanguage &&
						pair.targetLanguage === input.targetLanguage,
				)
			) {
				throw createProtocolError(
					'UNSUPPORTED_LANGUAGE_PAIR',
					'This language pair is not available.',
				);
			}

			sourceLanguage = input.sourceLanguage;
			targetLanguage = input.targetLanguage;
			message = null;
			failed = false;
			const token = ++generation;
			beginTranslation(token);

			// Remembering the pair on acceptance is what makes the next page of
			// the site start on its own; the write must not delay the start.
			// A site the user turned off stays off even after a manual start.
			if (!siteAutoTranslateDisabled) {
				const revision = ++sitePreferenceRevision;

				void deps.preferences
					.saveSiteAutoTranslate(origin, {
						sourceLanguage: input.sourceLanguage,
						targetLanguage: input.targetLanguage,
					})
					.then(() => {
						if (!disposed && !revoked && revision === sitePreferenceRevision) {
							autoTranslate = true;
						}
					})
					.catch(() => undefined);
			}
		} else if (input.action === 'setAutoTranslate') {
			if (
				input.enabled &&
				!pairs.some(
					(pair) =>
						pair.sourceLanguage === input.sourceLanguage &&
						pair.targetLanguage === input.targetLanguage,
				)
			) {
				throw createProtocolError(
					'UNSUPPORTED_LANGUAGE_PAIR',
					'This language pair is not available.',
				);
			}

			const revision = ++sitePreferenceRevision;
			const previous = { autoTranslate, siteAutoTranslateDisabled };
			autoTranslate = input.enabled;
			siteAutoTranslateDisabled = !input.enabled;

			try {
				if (input.enabled) {
					await deps.preferences.saveSiteAutoTranslate(origin, {
						sourceLanguage: input.sourceLanguage,
						targetLanguage: input.targetLanguage,
					});
				} else {
					await deps.preferences.disableSiteAutoTranslate(origin);
				}

				if (!disposed && !revoked && revision === sitePreferenceRevision && input.enabled) {
					sourceLanguage = input.sourceLanguage;
					targetLanguage = input.targetLanguage;
				}
			} catch (error) {
				if (!disposed && !revoked && revision === sitePreferenceRevision) {
					autoTranslate = previous.autoTranslate;
					siteAutoTranslateDisabled = previous.siteAutoTranslateDisabled;
				}

				throw error;
			}
		} else {
			stopWaitingForVisibility();
			started = true;
			generation += 1;
			phase = 'preparing';
			await deps.runtime.stop();

			try {
				await cancelDownload();
				await running;
				downloadPair = null;
			} finally {
				phase = null;
			}

			failed = false;
			message = null;

			if (input.action === 'restore') {
				const result = await deps.runtime.restore();
				message = result.restored ? null : protocolMessage('page.restore.partial');

				if (result.restored && revoked) {
					dispose();
				}
			}
		}

		return state();
	};

	const dispose = () => {
		if (disposed) {
			return;
		}

		void cancelDownload().catch(() => undefined);
		disposed = true;
		generation += 1;
		document.removeEventListener('visibilitychange', onVisibilityChange);
		window.removeEventListener('popstate', onNavigation);
		window.removeEventListener('hashchange', onNavigation);
		document.removeEventListener(DEFAULT_URL_CHANGE_EVENT_NAME, onNavigation);
		deps.runtime.dispose();
		deps.onDisposed();
	};

	const teardown = async (): Promise<UiPageTeardownResult> => {
		revoked = true;
		generation += 1;
		await cancelDownload().catch(() => undefined);
		phase = null;
		await deps.runtime.stop();

		try {
			const result = await deps.runtime.restore();

			if (result.restored) {
				dispose();
				return { disposed: true, restoration: 'restored' };
			}

			message = protocolMessage('page.restore.partial');
			return { disposed: false, restoration: 'partial' };
		} catch {
			message = protocolMessage('page.restore.partial');
			return { disposed: false, restoration: 'failed' };
		}
	};

	const onNavigation = () => {
		if (intentUrl !== location.href && running) {
			generation += 1;
			phase = null;
			void cancelDownload().catch(() => undefined);
		}
	};

	window.addEventListener('popstate', onNavigation);
	window.addEventListener('hashchange', onNavigation);
	document.addEventListener(DEFAULT_URL_CHANGE_EVENT_NAME, onNavigation);

	// Runs once the transport is started: the automatic start sends catalog and
	// start requests, which cannot leave the controller before that.
	const start = () => {
		void initialize()
			.then(() => autoStart())
			.catch(() => undefined);
	};

	return { start, state, command, teardown, dispose };
}
