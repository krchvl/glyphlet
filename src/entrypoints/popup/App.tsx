import { TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';
import { buildSourceLanguageOptions, buildTargetLanguageOptions } from '@/shared/languages';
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

function App({ backend }: AppProps) {
	const session = usePopupSession(backend);

	return (
		<div className="popup">
			<PopupHeader />

			{session.hydrated && <PopupBody session={session} backend={backend} />}
		</div>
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
