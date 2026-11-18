import { useCallback, useEffect, useState } from 'react';
import { TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';
import {
	buildLanguageOptions,
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
} from '@/shared/languages';
import { BANNER_PREFERENCES_STORAGE_KEYS } from '@/shared/banner-preferences';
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
import { useTextTranslation } from './lib/use-text-translation';

import './app.css';

export interface AppProps {
	backend?: PopupBackend;
}

const SPLASH_FADE_MS = 180;

function App({ backend }: AppProps) {
	const session = usePopupSession(backend);
	const settings = usePopupSettings();
	const [splashHidden, setSplashHidden] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);
	const [activeSection, setActiveSection] = useState<PopupSectionId | null>(null);
	const [defaultPickerOpen, setDefaultPickerOpen] = useState(false);
	const sectionOpen = activeSection !== null;
	const splashVisible = !splashHidden;
	const splashFading = session.hydrated && !splashHidden;

	useEffect(() => {
		if (!session.hydrated || splashHidden) {
			return;
		}

		const timer = window.setTimeout(() => setSplashHidden(true), SPLASH_FADE_MS);

		return () => window.clearTimeout(timer);
	}, [session.hydrated, splashHidden]);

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

			if (defaultPickerOpen) {
				setDefaultPickerOpen(false);
				event.preventDefault();

				return;
			}

			if (activeSection !== null) {
				setActiveSection(null);
				event.preventDefault();

				return;
			}

			setMenuOpen(false);
			event.preventDefault();
		};

		document.addEventListener('keydown', handleKeyDown);

		return () => document.removeEventListener('keydown', handleKeyDown);
	}, [menuOpen, activeSection, defaultPickerOpen]);

	const handleMenuButtonClick = useCallback(() => {
		if (activeSection !== null) {
			setActiveSection(null);

			return;
		}

		setMenuOpen((open) => !open);
	}, [activeSection]);

	const clearBannerPreferences = useCallback(async () => {
		await browser.storage.local.remove([
			BANNER_PREFERENCES_STORAGE_KEYS.neverTranslateLanguages,
			BANNER_PREFERENCES_STORAGE_KEYS.siteSnoozes,
		]);
	}, []);

	const defaultTargetOptions = buildLanguageOptions(session.languages).map((option) => ({
		...option,
		disabled: !session.languagePairs.some((pair) => pair.targetLanguage === option.value),
	}));

	return (
		<>
			{splashVisible && (
				<div
					className={
						splashFading
							? 'popup__canvas-dimming popup__canvas-dimming--fading'
							: 'popup__canvas-dimming'
					}
					aria-hidden="true"
				/>
			)}

			<div className="popup">
				<PopupHeader
					menuOpen={menuOpen}
					sectionOpen={sectionOpen}
					onMenuButtonClick={handleMenuButtonClick}
				/>

				<div className="popup__stage">
					<div
						className={cx(
							'popup__translate',
							(menuOpen || sectionOpen) && 'popup__translate--pushed',
						)}
						inert={menuOpen || sectionOpen || undefined}
					>
						{session.hydrated && <PopupBody session={session} backend={backend} />}
					</div>

					<PopupMenu
						open={menuOpen}
						section={activeSection}
						onNavigate={setActiveSection}
						version={browser.runtime.getManifest().version}
					/>

					<PopupSections
						section={activeSection}
						version={browser.runtime.getManifest().version}
						theme={settings.theme}
						onThemeChange={settings.setTheme}
						defaultTargetLanguage={settings.defaultTargetLanguage}
						onOpenDefaultLanguagePicker={() => setDefaultPickerOpen(true)}
						pairStatuses={session.pairStatuses}
						onDeletePair={backend?.deletePair}
						onCancelPairDownload={backend?.cancelPairDownload}
						onClearBannerPreferences={clearBannerPreferences}
						onClearTypedText={session.clearTypedText}
					/>
				</div>

				<LanguagePicker
					open={defaultPickerOpen}
					value={settings.defaultTargetLanguage ?? ''}
					options={defaultTargetOptions}
					onPick={(picked) => {
						settings.setDefaultTargetLanguage(picked);
						setDefaultPickerOpen(false);
					}}
					onClose={() => setDefaultPickerOpen(false)}
					ariaLabel="Choose default target language"
					pairStatuses={session.pairStatuses}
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
			</div>
		</>
	);
}

function PopupBody({
	session,
	backend,
}: {
	session: ReturnType<typeof usePopupSession>;
	backend?: PopupBackend;
}) {
	const pairExists = session.languagePairs.some(
		(candidate) =>
			candidate.sourceLanguage === session.sourceLanguage &&
			candidate.targetLanguage === session.targetLanguage,
	);
	const translation = useTextTranslation(
		{
			sourceLanguage: session.sourceLanguage,
			targetLanguage: session.targetLanguage,
			text: session.sourceText,
			enabled: pairExists && session.sourceLanguage !== session.targetLanguage,
			initialDisplayed: session.savedResult
				? { ...session.savedResult, sourceText: session.sourceText }
				: undefined,
		},
		backend,
	);

	const sourceOptions = buildSourceLanguageOptions(session.languagePairs);
	const targetOptions = buildTargetLanguageOptions(session.languagePairs, session.sourceLanguage);

	return (
		<>
			<LanguageBar
				sourceValue={session.sourceLanguage}
				targetValue={session.targetLanguage}
				sourceOptions={sourceOptions}
				targetOptions={targetOptions}
				onSourceChange={session.setSourceLanguage}
				onTargetChange={session.setTargetLanguage}
				onSwap={() => session.swapLanguages()}
				swapDisabled={!session.canSwap}
				pairStatuses={session.pairStatuses}
			/>

			<TranslationCards
				sourceText={session.sourceText}
				onSourceTextChange={session.setSourceText}
				translatedText={translation.translatedText}
				statusMessage={translation.statusMessage}
				statusTone={translation.statusTone}
				maxSourceLength={TEXT_TRANSLATION_MAX_LENGTH}
				onRetry={translation.retry}
			/>
		</>
	);
}

export default App;
