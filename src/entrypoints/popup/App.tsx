import { useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';
import { buildSourceLanguageOptions, buildTargetLanguageOptions } from '@/shared/languages';
import { BrandMark, cx, ProgressBar } from '@/shared/ui';
import { LanguageBar } from '@/widgets/language-bar';
import { PopupHeader } from '@/widgets/popup-header';
import { PopupMenu } from '@/widgets/popup-menu';
import { TranslationCards } from '@/widgets/translation-cards';

import type { PopupBackend } from './lib/backend';
import { applyRevealOrigin, computeRevealOrigin } from './lib/menu-reveal';
import { usePopupSession } from './lib/use-popup-session';
import { useTextTranslation } from './lib/use-text-translation';

import './app.css';

export interface AppProps {
	backend?: PopupBackend;
}

const SPLASH_FADE_MS = 180;

function App({ backend }: AppProps) {
	const session = usePopupSession(backend);
	const [splashHidden, setSplashHidden] = useState(false);
	const [menuOpen, setMenuOpen] = useState(false);
	const shellRef = useRef<HTMLDivElement | null>(null);
	const menuRootRef = useRef<HTMLDivElement | null>(null);
	const splashVisible = !splashHidden;
	const splashFading = session.hydrated && !splashHidden;

	useEffect(() => {
		if (!session.hydrated || splashHidden) {
			return;
		}

		const timer = window.setTimeout(() => setSplashHidden(true), SPLASH_FADE_MS);

		return () => window.clearTimeout(timer);
	}, [session.hydrated, splashHidden]);

	const handleMenuOpen = (event: MouseEvent<HTMLButtonElement>) => {
		const shell = shellRef.current;
		const menuRoot = menuRootRef.current;

		if (!shell || !menuRoot) {
			return;
		}

		const origin = computeRevealOrigin(
			shell.getBoundingClientRect(),
			event.currentTarget.getBoundingClientRect(),
		);

		// Land the origin with transitions suppressed and flush the styles, so
		// the var change cannot start a stale zero-radius transition whose kept
		// start value would otherwise pull the reveal off the button.
		menuRoot.style.transition = 'none';
		applyRevealOrigin(menuRoot, origin);

		getComputedStyle(menuRoot).getPropertyValue('clip-path');

		menuRoot.style.transition = '';
		setMenuOpen(true);
	};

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

			<div className="popup" ref={shellRef}>
				<PopupHeader onMenuOpen={handleMenuOpen} />

				{session.hydrated && <PopupBody session={session} backend={backend} />}

				<div
					className={cx('popup__scrim', menuOpen && 'popup__scrim--visible')}
					aria-hidden="true"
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

				<PopupMenu open={menuOpen} onClose={() => setMenuOpen(false)} rootRef={menuRootRef} />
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
