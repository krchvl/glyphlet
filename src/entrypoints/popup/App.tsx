import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';
import {
	buildLanguageOptions,
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
} from '@/shared/languages';
import { BANNER_PREFERENCES_STORAGE_KEYS } from '@/shared/banner-preferences';
import { SITE_AUTO_TRANSLATE_STORAGE_KEY } from '@/shared/site-auto-translate';
import { ELEMENT_RULES_STORAGE_KEY } from '@/shared/site-element-rules';
import { PAGE_OFFER_DISMISSED_STORAGE_KEY } from '@/shared/page-controls';
import { resolveThemePreference } from '@/shared/settings';
import { resolveUiLocale } from '@/shared/i18n/browser-locale';
import { I18nProvider } from '@/shared/i18n/provider';
import { useLocale, useT } from '@/shared/i18n/react';
import { createUiTranslator } from '@/shared/i18n/translator';
import type { InterfaceLanguagePreference, Locale } from '@/shared/i18n/types';
import type { ThemePreference } from '@/shared/settings';
import { BrandMark, cx, ProgressBar } from '@/shared/ui';
import { LanguageBar } from '@/widgets/language-bar';
import { LanguagePicker } from '@/widgets/language-picker';
import { PopupHeader } from '@/widgets/popup-header';
import { PopupMenu } from '@/widgets/popup-menu';
import { PopupSections } from '@/widgets/popup-sections';
import type { PopupSectionId } from '@/widgets/popup-sections';
import { TranslationCards } from '@/widgets/translation-cards';

import type { PopupBackend } from './lib/backend';
import { usePopupSession } from './lib/use-popup-session';
import { usePopupSettings } from './lib/use-popup-settings';
import type { LanguageDefaultSide, PopupSettings } from './lib/use-popup-settings';
import { useTextTranslation } from './lib/use-text-translation';
import { PageControls } from '@/widgets/page-controls/PageControls';
import { usePageControls } from './lib/use-page-controls';
import { useElementRules } from './lib/use-element-rules';
import { useModelDownloadProgress } from './lib/use-model-download-progress';
import { useOnboardingStatus } from './lib/use-onboarding-status';
import { downloadLanguages } from './lib/onboarding-downloads';
import { Onboarding } from '@/widgets/onboarding';
import { ProgressIsland } from '@/widgets/progress-island';
import type { ModelDownloadProgress } from './lib/use-text-translation';

import './app.css';

export interface AppProps {
	backend?: PopupBackend;
}

const SPLASH_FADE_MS = 180;

// The theme's fill animates from zero to full width, so it needs a painted
// empty state first. The language swap waits for its own splash frame instead
// of a fixed delay, see the pending-language effect.
const SPLASH_PROGRESS_KICK_MS = 30;

const THEME_SPLASH_HOLD_MS = 600;
// The language splash is anchored to the swap itself rather than to a fixed
// duration: it fades once the re-rendered interface has painted, so the long
// commit and whatever the browser queues after it stay behind the overlay. The
// hold only keeps the fade from starting on that very first painted frame.
const LANGUAGE_SPLASH_SETTLE_MS = 80;

const SECTION_CLOSE_MS = 320;

type SplashPhase = 'hidden' | 'visible' | 'fading';

// The theme swap has a fixed, known duration, so its splash fills a determinate
// bar. A language change blocks for as long as the full re-render takes, so its
// splash uses the indeterminate bar the startup splash uses.
type SplashKind = 'theme' | 'language';

function App({ backend }: AppProps) {
	const settings = usePopupSettings();
	const locale = useMemo(
		() => resolveUiLocale(settings.interfaceLanguage),
		[settings.interfaceLanguage],
	);
	const translator = useMemo(() => createUiTranslator(locale), [locale]);

	useEffect(() => {
		document.documentElement.lang = locale;
	}, [locale]);

	return (
		<I18nProvider translator={translator}>
			<AppContent backend={backend} settings={settings} />
		</I18nProvider>
	);
}

function AppContent({ backend, settings }: AppProps & { settings: PopupSettings }) {
	const t = useT();
	const locale = useLocale();
	const session = usePopupSession(backend);
	const page = usePageControls(session.backend);
	const elementRules = useElementRules(session.backend, page.control?.origin ?? null);
	const modelDownloads = useModelDownloadProgress(session.backend);
	const onboarding = useOnboardingStatus();
	// The flow prices its language tiles from the catalog, so it waits for the
	// session as well: the splash covers that, and the flow appears complete.
	const onboardingReady = session.hydrated && onboarding.pending !== null;
	const onboardingVisible = onboardingReady && onboarding.pending === true;
	const [splashHidden, setSplashHidden] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);
	const [activeSection, setActiveSection] = useState<PopupSectionId | null>(null);
	const [renderedSection, setRenderedSection] = useState<PopupSectionId | null>(null);
	const [defaultPickerSide, setDefaultPickerSide] = useState<LanguageDefaultSide | null>(null);
	const [splashPhase, setSplashPhase] = useState<SplashPhase>('hidden');
	const [splashKind, setSplashKind] = useState<SplashKind>('theme');
	const [splashProgress, setSplashProgress] = useState(0);
	const [languageNotice, setLanguageNotice] = useState<Locale | null>(null);
	const [textDownloadProgress, setTextDownloadProgress] = useState<ModelDownloadProgress | null>(
		null,
	);
	const [textProgress, setTextProgress] = useState<{
		sourceLanguage: string;
		targetLanguage: string;
	} | null>(null);
	const [textError, setTextError] = useState<string | null>(null);
	const clearDownloadFailure = modelDownloads.clearFailure;
	const splashTimersRef = useRef<number[]>([]);
	// Bumped by every splash start, so a frame callback left over from an earlier
	// swap cannot end a newer splash or announce a locale that was replaced.
	const splashSequenceRef = useRef(0);
	// A frame callback can outlive the component; this stops it from touching state.
	const mountedRef = useRef(true);
	const menuButtonRef = useRef<HTMLButtonElement | null>(null);
	const detailBackRef = useRef<(() => boolean) | null>(null);
	const sectionCloseTimerRef = useRef<number | null>(null);
	const sectionOpen = activeSection !== null;
	const splashVisible = !splashHidden;
	const splashFading = onboardingReady && !splashHidden;
	const setDefaultTargetLanguage = settings.setDefaultTargetLanguage;
	const togglePageControls = page.toggle;
	const setDefaultSourceLanguage = settings.setDefaultSourceLanguage;
	const openDefaultLanguagePicker = useCallback(
		(side: LanguageDefaultSide) => setDefaultPickerSide(side),
		[],
	);
	const closeDefaultLanguagePicker = useCallback(() => setDefaultPickerSide(null), []);
	const pickDefaultLanguage = useCallback(
		(side: LanguageDefaultSide, picked: string) => {
			if (side === 'sourceLanguage') {
				setDefaultSourceLanguage(picked);
			} else {
				setDefaultTargetLanguage(picked);
			}

			setDefaultPickerSide(null);
		},
		[setDefaultSourceLanguage, setDefaultTargetLanguage],
	);
	const hidePageControls = useCallback(() => togglePageControls(false), [togglePageControls]);
	// The element picker is page UI; closing the popup hands the window back to
	// the page the user is picking on.
	const closePopupForPicker = useCallback(() => window.close(), []);
	const clearSectionCloseTimer = useCallback(() => {
		if (sectionCloseTimerRef.current !== null) {
			window.clearTimeout(sectionCloseTimerRef.current);
			sectionCloseTimerRef.current = null;
		}
	}, []);
	const openSection = useCallback(
		(section: PopupSectionId) => {
			clearSectionCloseTimer();
			setRenderedSection(section);
			setActiveSection(section);
		},
		[clearSectionCloseTimer],
	);
	const closeSection = useCallback(() => {
		clearSectionCloseTimer();
		setActiveSection(null);
		sectionCloseTimerRef.current = window.setTimeout(() => {
			setRenderedSection(null);
			sectionCloseTimerRef.current = null;
		}, SECTION_CLOSE_MS);
	}, [clearSectionCloseTimer]);

	useEffect(() => clearSectionCloseTimer, [clearSectionCloseTimer]);

	const dictionaryPair = useMemo(
		() => ({ sourceLanguage: session.sourceLanguage, targetLanguage: session.targetLanguage }),
		[session.sourceLanguage, session.targetLanguage],
	);
	const dictionaryLanguageOptions = useMemo(() => {
		const codes = new Set<string>();

		for (const pair of session.languagePairs) {
			codes.add(pair.sourceLanguage);
			codes.add(pair.targetLanguage);
		}

		return buildLanguageOptions([...codes], locale);
	}, [session.languagePairs, locale]);

	useEffect(() => {
		if (!onboardingReady || splashHidden) {
			return;
		}

		const timer = window.setTimeout(() => setSplashHidden(true), SPLASH_FADE_MS);

		return () => window.clearTimeout(timer);
	}, [onboardingReady, splashHidden]);

	// Escape closes exactly one layer, topmost first: the default-language
	// picker, then the section, then the menu.
	useEffect(() => {
		if (!menuOpen) {
			return;
		}

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape' || event.defaultPrevented) {
				return;
			}

			if (defaultPickerSide !== null) {
				setDefaultPickerSide(null);
				event.preventDefault();

				return;
			}

			if (activeSection !== null) {
				if (detailBackRef.current?.() !== true) {
					closeSection();
				}
				event.preventDefault();

				return;
			}

			setMenuOpen(false);
			menuButtonRef.current?.focus();
			event.preventDefault();
		};

		document.addEventListener('keydown', handleKeyDown);

		return () => document.removeEventListener('keydown', handleKeyDown);
	}, [menuOpen, activeSection, defaultPickerSide, closeSection]);

	const handleMenuButtonClick = useCallback(() => {
		if (activeSection !== null) {
			if (detailBackRef.current?.() === true) {
				return;
			}

			closeSection();

			return;
		}

		setMenuOpen((open) => !open);
	}, [activeSection, closeSection]);

	const clearSplashTimers = useCallback(() => {
		for (const timer of splashTimersRef.current) {
			window.clearTimeout(timer);
		}

		splashTimersRef.current = [];
	}, []);

	useEffect(() => clearSplashTimers, [clearSplashTimers]);

	useEffect(() => {
		// StrictMode runs mount -> cleanup -> mount in development; a cleanup
		// from the simulated unmount must not leave the popup permanently
		// "unmounted", which would strand a language splash that waits for paint.
		mountedRef.current = true;

		return () => {
			mountedRef.current = false;
		};
	}, []);

	// A splash only covers a swap that is synchronous once it commits: the
	// theme's CSS transitions and the language's full re-render run underneath,
	// so the bar reports the swap's own duration, not real work.
	const beginSplash = useCallback(
		(kind: SplashKind) => {
			clearSplashTimers();
			splashSequenceRef.current += 1;
			setSplashKind(kind);
			setSplashProgress(0);
			setSplashPhase('visible');

			if (kind === 'theme') {
				splashTimersRef.current = [
					// The fill transitions from zero to full width, so it needs a
					// painted empty state first.
					window.setTimeout(() => setSplashProgress(100), SPLASH_PROGRESS_KICK_MS),
				];
			}
		},
		[clearSplashTimers],
	);

	// The splash stays up until the work behind it has been painted, so the
	// hold is counted from here rather than from the start of the swap.
	const endSplash = useCallback((holdMs: number, onCovered?: () => void) => {
		splashTimersRef.current.push(
			window.setTimeout(() => {
				setSplashPhase('fading');
				onCovered?.();
			}, holdMs),
			window.setTimeout(() => setSplashPhase('hidden'), holdMs + SPLASH_FADE_MS),
		);
	}, []);

	// The island owns both the notice's visible time and its leaving
	// transition, so the popup only has to hold which language was applied.
	const showLanguageNotice = useCallback((nextLocale: Locale) => {
		setLanguageNotice(nextLocale);
	}, []);

	const dismissLanguageNotice = useCallback(() => {
		setLanguageNotice(null);
	}, []);

	const setTheme = settings.setTheme;
	const handleThemeChange = useCallback(
		(next: ThemePreference) => {
			const resolved = resolveThemePreference(
				next,
				window.matchMedia('(prefers-color-scheme: dark)').matches,
			);

			setTheme(next);

			// The theme's own CSS transitions are what the splash hides; a
			// preference that resolves to the current theme has nothing to cover.
			if (resolved !== document.documentElement.dataset.theme) {
				beginSplash('theme');
				endSplash(THEME_SPLASH_HOLD_MS);
			}
		},
		[beginSplash, endSplash, setTheme],
	);

	const setInterfaceLanguage = settings.setInterfaceLanguage;
	const [pendingLanguage, setPendingLanguage] = useState<InterfaceLanguagePreference | null>(null);
	const handleInterfaceLanguageChange = useCallback(
		(next: InterfaceLanguagePreference) => {
			// A preference that resolves to the current locale changes nothing on
			// screen, so it is stored without covering the popup.
			if (resolveUiLocale(next) === locale) {
				setInterfaceLanguage(next);

				return;
			}

			setLanguageNotice(null);
			beginSplash('language');
			setPendingLanguage(next);
		},
		[beginSplash, locale, setInterfaceLanguage],
	);

	// The splash renders in one commit and the locale is stored after that commit
	// has been painted, so the re-render that blocks the main thread happens
	// behind an overlay that is already on screen. A timer would count from the
	// commit rather than from the frame, so the swap waits for paint.
	useEffect(() => {
		if (pendingLanguage === null) {
			return;
		}

		const nextLocale = resolveUiLocale(pendingLanguage);
		const sequence = splashSequenceRef.current;

		const afterPaint = (callback: () => void) => {
			window.requestAnimationFrame(() => {
				window.requestAnimationFrame(() => {
					if (mountedRef.current) {
						callback();
					}
				});
			});
		};

		afterPaint(() => {
			// A newer change replaced this swap while it waited for its frame: the
			// effect re-ran with the newer preference, which owns the swap now.
			if (sequence !== splashSequenceRef.current) {
				return;
			}

			setInterfaceLanguage(pendingLanguage);
			setPendingLanguage(null);

			// The hold starts once the new copy has been painted: the commit
			// above blocks for a moment, and a timer started next to it would
			// count that pause against the splash's own visible time.
			afterPaint(() => {
				if (sequence !== splashSequenceRef.current) {
					return;
				}

				// The notice names the language in the new copy, so it appears as
				// the splash fades rather than while it still covers the popup.
				endSplash(LANGUAGE_SPLASH_SETTLE_MS, () => showLanguageNotice(nextLocale));
			});
		});
	}, [endSplash, pendingLanguage, setInterfaceLanguage, showLanguageNotice]);

	const clearBannerPreferences = useCallback(async () => {
		await browser.storage.local.remove([
			BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages,
			BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes,
			SITE_AUTO_TRANSLATE_STORAGE_KEY,
			PAGE_OFFER_DISMISSED_STORAGE_KEY,
			ELEMENT_RULES_STORAGE_KEY,
		]);
	}, []);

	const defaultTargetOptions = useMemo(() => {
		const supportedTargets = new Set(session.languagePairs.map((pair) => pair.targetLanguage));

		return buildLanguageOptions(session.languages, locale).map((option) => ({
			...option,
			disabled: !supportedTargets.has(option.value),
		}));
	}, [session.languages, session.languagePairs, locale]);
	const defaultSourceOptions = useMemo(() => {
		const supportedSources = new Set(session.languagePairs.map((pair) => pair.sourceLanguage));

		return buildLanguageOptions(session.languages, locale).map((option) => ({
			...option,
			disabled: !supportedSources.has(option.value),
		}));
	}, [session.languages, session.languagePairs, locale]);
	const pageProgress = useMemo(() => {
		if (
			!page.control ||
			(page.control.phase !== 'preparing' &&
				page.control.phase !== 'downloading' &&
				page.control.phase !== 'restoring')
		) {
			return null;
		}

		return {
			phase: page.control.phase,
			sourceLanguage: page.control.sourceLanguage,
			targetLanguage: page.control.targetLanguage,
		};
	}, [page.control]);

	return (
		<>
			{(splashVisible || splashPhase !== 'hidden') && (
				<div
					className={cx(
						'popup__canvas-dimming',
						(splashFading || splashPhase === 'fading') && 'popup__canvas-dimming--fading',
					)}
					aria-hidden="true"
				/>
			)}

			<div className="popup" inert={onboardingVisible || undefined}>
				<PopupHeader
					menuOpen={menuOpen}
					sectionOpen={sectionOpen}
					pageControlsOpen={session.hydrated && page.expanded && !menuOpen && !sectionOpen}
					menuButtonRef={menuButtonRef}
					onMenuButtonClick={handleMenuButtonClick}
					onHidePageControls={hidePageControls}
				/>

				<div className="popup__stage">
					<div
						className={cx(
							'popup__translate',
							(menuOpen || sectionOpen) && 'popup__translate--pushed',
						)}
						inert={menuOpen || sectionOpen || undefined}
					>
						{session.hydrated && (
							<>
								<PageControls
									page={page}
									pairs={session.languagePairs}
									pairStatuses={session.pairStatuses}
									elementRules={elementRules}
									onPickerStarted={closePopupForPicker}
								/>
								<div
									className={cx(
										'popup__text-content',
										page.expanded && 'popup__text-content--pushed',
									)}
									inert={page.expanded || undefined}
									aria-hidden={page.expanded || undefined}
								>
									<PopupBody
										session={session}
										backend={session.backend}
										onDownloadProgressChange={setTextDownloadProgress}
										onTranslatingChange={setTextProgress}
										onTranslationErrorChange={setTextError}
									/>
								</div>
							</>
						)}
					</div>

					<PopupMenu
						open={menuOpen}
						section={activeSection}
						onNavigate={openSection}
						version={browser.runtime.getManifest().version}
					/>

					<PopupSections
						section={activeSection}
						version={browser.runtime.getManifest().version}
						theme={settings.theme}
						onThemeChange={handleThemeChange}
						interfaceLanguage={settings.interfaceLanguage}
						onInterfaceLanguageChange={handleInterfaceLanguageChange}
						defaults={{
							sourceLanguage: settings.defaultSourceLanguage,
							targetLanguage: settings.defaultTargetLanguage,
						}}
						onOpenDefaultLanguagePicker={openDefaultLanguagePicker}
						pairStatuses={session.pairStatuses}
						onDeletePair={session.backend.deletePair}
						onCancelPairDownload={session.backend.cancelPairDownload}
						onRefreshPairStatuses={session.refreshPairStatuses}
						getModelInfo={session.backend.getModelInfo}
						checkModel={session.backend.checkModel}
						downloadModel={session.backend.downloadModel}
						onModelDownloadsStarted={modelDownloads.track}
						onModelsAlreadyDownloaded={(sourceLanguage, targetLanguage) =>
							modelDownloads.report('error.modelsAlreadyDownloaded', sourceLanguage, targetLanguage)
						}
						dictionaryPair={dictionaryPair}
						languageOptions={dictionaryLanguageOptions}
						getDictionaryRules={session.backend.getDictionaryRules}
						saveDictionaryRule={session.backend.saveDictionaryRule}
						deleteDictionaryRule={session.backend.deleteDictionaryRule}
						toggleDictionarySet={session.backend.toggleDictionarySet}
						getUserDictionaries={session.backend.getUserDictionaries}
						createUserDictionary={session.backend.createUserDictionary}
						deleteUserDictionary={session.backend.deleteUserDictionary}
						toggleUserDictionary={session.backend.toggleUserDictionary}
						addUserDictionaryWord={session.backend.addUserDictionaryWord}
						updateUserDictionaryWord={session.backend.updateUserDictionaryWord}
						deleteUserDictionaryWord={session.backend.deleteUserDictionaryWord}
						getElementRuleSites={session.backend.getElementRuleSites}
						getElementRules={session.backend.getElementRules}
						toggleElementRule={session.backend.toggleElementRule}
						removeElementRule={session.backend.removeElementRule}
						onClearBannerPreferences={clearBannerPreferences}
						onClearTypedText={session.clearTypedText}
						detailBackRef={detailBackRef}
						renderedSection={renderedSection}
					/>
				</div>

				<LanguagePicker
					open={defaultPickerSide === 'sourceLanguage'}
					value={settings.defaultSourceLanguage ?? ''}
					options={defaultSourceOptions}
					onPick={(picked) => pickDefaultLanguage('sourceLanguage', picked)}
					onClose={closeDefaultLanguagePicker}
					ariaLabel={t('settings.chooseSource')}
					pairStatuses={session.pairStatuses}
				/>

				<LanguagePicker
					open={defaultPickerSide === 'targetLanguage'}
					value={settings.defaultTargetLanguage ?? ''}
					options={defaultTargetOptions}
					onPick={(picked) => pickDefaultLanguage('targetLanguage', picked)}
					onClose={closeDefaultLanguagePicker}
					ariaLabel={t('settings.chooseTarget')}
					pairStatuses={session.pairStatuses}
				/>

				<ProgressIsland
					textDownload={textDownloadProgress ?? modelDownloads.progress}
					pageProgress={pageProgress}
					textProgress={textProgress}
					textError={textError}
					downloadFailure={modelDownloads.failure}
					onDismissDownloadFailure={clearDownloadFailure}
					languageNotice={languageNotice}
					onDismissLanguageNotice={dismissLanguageNotice}
				/>

				{splashVisible && (
					<div
						className={splashFading ? 'popup__loading popup__loading--fading' : 'popup__loading'}
						role="status"
						aria-busy={!session.hydrated}
						aria-hidden={session.hydrated}
					>
						<BrandMark variant="light" size={56} animated={!session.hydrated} />

						<ProgressBar tone="dark" />
					</div>
				)}

				{splashPhase !== 'hidden' && (
					<div
						className={
							splashPhase === 'fading' ? 'popup__loading popup__loading--fading' : 'popup__loading'
						}
						aria-hidden="true"
					>
						<BrandMark variant="light" size={56} />

						{splashKind === 'theme' ? (
							<ProgressBar tone="dark" value={splashProgress} />
						) : (
							<ProgressBar tone="dark" />
						)}
					</div>
				)}
			</div>

			{onboardingVisible && (
				<Onboarding
					interfaceLanguage={settings.interfaceLanguage}
					theme={settings.theme}
					// The splash covers a repaint of the normal popup; here the flow
					// itself is what changes, so the preferences apply immediately.
					onInterfaceLanguageChange={settings.setInterfaceLanguage}
					onThemeChange={settings.setTheme}
					pairStatuses={session.pairStatuses}
					languageCodes={session.languages}
					downloadLanguages={(languages) =>
						downloadLanguages(session.backend, languages, session.pairStatuses)
					}
					onDownloadStarted={modelDownloads.trackBatch}
					onComplete={onboarding.complete}
				/>
			)}
		</>
	);
}

const PopupBody = memo(
	function PopupBody({
		session,
		backend,
		onDownloadProgressChange,
		onTranslatingChange,
		onTranslationErrorChange,
	}: {
		session: ReturnType<typeof usePopupSession>;
		backend?: PopupBackend;
		onDownloadProgressChange: (progress: ModelDownloadProgress | null) => void;
		onTranslatingChange: (pair: { sourceLanguage: string; targetLanguage: string } | null) => void;
		onTranslationErrorChange: (message: string | null) => void;
	}) {
		const t = useT();
		const locale = useLocale();
		const pairExists = useMemo(
			() =>
				session.languagePairs.some(
					(candidate) =>
						candidate.sourceLanguage === session.sourceLanguage &&
						candidate.targetLanguage === session.targetLanguage,
				),
			[session.languagePairs, session.sourceLanguage, session.targetLanguage],
		);
		const translation = useTextTranslation(
			{
				sourceLanguage: session.sourceLanguage,
				targetLanguage: session.targetLanguage,
				text: session.sourceText,
				enabled: pairExists && session.sourceLanguage !== session.targetLanguage,
				onRequestSettled: session.refreshPairStatuses,
				initialDisplayed: session.savedResult
					? { ...session.savedResult, sourceText: session.sourceText }
					: undefined,
			},
			backend,
		);
		useEffect(() => {
			onDownloadProgressChange(translation.downloadProgress);
		}, [translation.downloadProgress, onDownloadProgressChange]);

		useEffect(() => {
			onTranslatingChange(
				translation.requestInFlight
					? {
							sourceLanguage: session.sourceLanguage,
							targetLanguage: session.targetLanguage,
						}
					: null,
			);
		}, [
			translation.requestInFlight,
			session.sourceLanguage,
			session.targetLanguage,
			onTranslatingChange,
		]);

		useEffect(() => {
			onTranslationErrorChange(translation.status === 'error' ? translation.statusMessage : null);
		}, [translation.status, translation.statusMessage, onTranslationErrorChange]);

		const sourceOptions = useMemo(
			() => buildSourceLanguageOptions(session.languagePairs, locale),
			[session.languagePairs, locale],
		);
		const targetOptions = useMemo(
			() => buildTargetLanguageOptions(session.languagePairs, session.sourceLanguage, locale),
			[session.languagePairs, session.sourceLanguage, locale],
		);
		const swapLanguages = session.swapLanguages;
		const seedSwappedText = translation.seedSwappedText;
		const translatedText = translation.translatedText;
		const sourceText = session.sourceText;
		const sourceLanguage = session.sourceLanguage;
		const targetLanguage = session.targetLanguage;
		const setSourceText = session.setSourceText;

		const handleSwap = useCallback(() => {
			const swapped = swapLanguages();

			if (!swapped) {
				return;
			}

			if (translatedText !== '') {
				seedSwappedText({
					sourceLanguage: targetLanguage,
					targetLanguage: sourceLanguage,
					text: translatedText,
					translatedText: sourceText,
				});
				setSourceText(translatedText);
			}
		}, [
			translatedText,
			seedSwappedText,
			swapLanguages,
			sourceLanguage,
			targetLanguage,
			sourceText,
			setSourceText,
		]);

		return (
			<>
				<LanguageBar
					sourceValue={session.sourceLanguage}
					targetValue={session.targetLanguage}
					sourceOptions={sourceOptions}
					targetOptions={targetOptions}
					onSourceChange={session.setSourceLanguage}
					onTargetChange={session.setTargetLanguage}
					onSwap={handleSwap}
					swapDisabled={!session.canSwap}
					pairStatuses={session.pairStatuses}
				/>

				<TranslationCards
					sourceText={session.sourceText}
					onSourceTextChange={session.setSourceText}
					translatedText={translation.translatedText}
					statusMessage={
						session.hydrationError && translation.statusMessage === null
							? t('error.sessionLoadFailed')
							: translation.statusMessage
					}
					statusTone={
						session.hydrationError && translation.statusMessage === null
							? 'error'
							: translation.statusTone
					}
					maxSourceLength={TEXT_TRANSLATION_MAX_LENGTH}
					onRetry={
						session.hydrationError && translation.statusMessage === null
							? session.retryHydration
							: translation.retry
					}
				/>
			</>
		);
	},
	(previous, next) =>
		previous.backend === next.backend &&
		previous.onDownloadProgressChange === next.onDownloadProgressChange &&
		previous.onTranslatingChange === next.onTranslatingChange &&
		previous.onTranslationErrorChange === next.onTranslationErrorChange &&
		Object.keys(previous.session).every((key) =>
			Object.is(
				previous.session[key as keyof typeof previous.session],
				next.session[key as keyof typeof next.session],
			),
		),
);

export default App;
