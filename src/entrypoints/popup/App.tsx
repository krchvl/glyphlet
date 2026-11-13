import { useState } from 'react';

import { TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';
import { buildSourceLanguageOptions, buildTargetLanguageOptions } from '@/shared/languages';
import { LanguageBar } from '@/widgets/language-bar';
import { PopupHeader } from '@/widgets/popup-header';
import { TranslationCards } from '@/widgets/translation-cards';

import type { PopupBackend } from './lib/backend';
import { useLanguagePair } from './lib/use-language-pair';
import { useTextTranslation } from './lib/use-text-translation';

import './app.css';

export interface AppProps {
	backend?: PopupBackend;
}

function App({ backend }: AppProps) {
	const pair = useLanguagePair(backend);
	const [sourceText, setSourceText] = useState('');
	const pairExists = pair.languagePairs.some(
		(candidate) =>
			candidate.sourceLanguage === pair.sourceLanguage &&
			candidate.targetLanguage === pair.targetLanguage,
	);
	const translation = useTextTranslation(
		{
			sourceLanguage: pair.sourceLanguage,
			targetLanguage: pair.targetLanguage,
			text: sourceText,
			enabled: pair.hydrated && pairExists && pair.sourceLanguage !== pair.targetLanguage,
		},
		backend,
	);

	const sourceOptions = buildSourceLanguageOptions(pair.languagePairs);
	const targetOptions = buildTargetLanguageOptions(pair.languagePairs, pair.sourceLanguage);

	return (
		<div className="popup">
			<PopupHeader />

			<LanguageBar
				sourceValue={pair.sourceLanguage}
				targetValue={pair.targetLanguage}
				sourceOptions={sourceOptions}
				targetOptions={targetOptions}
				onSourceChange={pair.setSourceLanguage}
				onTargetChange={pair.setTargetLanguage}
				onSwap={() => pair.swapLanguages()}
				swapDisabled={!pair.canSwap}
			/>

			<TranslationCards
				sourceText={sourceText}
				onSourceTextChange={setSourceText}
				translatedText={translation.translatedText}
				statusMessage={translation.statusMessage}
				statusTone={translation.statusTone}
				maxSourceLength={TEXT_TRANSLATION_MAX_LENGTH}
				onRetry={translation.retry}
			/>
		</div>
	);
}

export default App;
