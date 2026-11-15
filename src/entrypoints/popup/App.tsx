import { useEffect, useState } from 'react';
import { TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';
import { buildSourceLanguageOptions, buildTargetLanguageOptions } from '@/shared/languages';
import { BrandMark, ProgressBar } from '@/shared/ui';
import { LanguageBar } from '@/widgets/language-bar';
import { PopupHeader } from '@/widgets/popup-header';
import { TranslationCards } from '@/widgets/translation-cards';

import type { PopupBackend } from './lib/backend';
import { usePopupSession } from './lib/use-popup-session';
import { useTextTranslation } from './lib/use-text-translation';

import './app.css';

export interface AppProps {
	backend?: PopupBackend;
}

const SPLASH_FADE_MS = 180;
const BANNER_MESSAGE_MS = 2500;

function App({ backend }: AppProps) {
	const session = usePopupSession(backend);
	const [splashHidden, setSplashHidden] = useState(false);
	const [bannerMessage, setBannerMessage] = useState<string | null>(null);
	const [bannerPending, setBannerPending] = useState(false);
	const splashVisible = !splashHidden;
	const splashFading = session.hydrated && !splashHidden;

	useEffect(() => {
		if (!session.hydrated || splashHidden) {
			return;
		}

		const timer = window.setTimeout(() => setSplashHidden(true), SPLASH_FADE_MS);

		return () => window.clearTimeout(timer);
	}, [session.hydrated, splashHidden]);

	useEffect(() => {
		if (bannerMessage === null) {
			return;
		}

		const timer = window.setTimeout(() => setBannerMessage(null), BANNER_MESSAGE_MS);

		return () => window.clearTimeout(timer);
	}, [bannerMessage]);

	async function handleShowBanner() {
		if (bannerPending) {
			return;
		}

		setBannerPending(true);

		try {
			const result = await session.showBanner();

			setBannerMessage(
				result.shown
					? 'Banner injected'
					: result.reason === 'no-tab'
						? 'No active tab'
						: 'Page unavailable',
			);
		} catch {
			setBannerMessage('Could not show banner');
		} finally {
			setBannerPending(false);
		}
	}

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
					onShowBanner={() => {
						void handleShowBanner();
					}}
					bannerMessage={bannerMessage}
					bannerPending={bannerPending}
				/>

				{session.hydrated && <PopupBody session={session} backend={backend} />}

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
