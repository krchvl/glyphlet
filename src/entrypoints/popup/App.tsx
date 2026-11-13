import { useState } from 'react';

import {
	AUTO_SOURCE,
	buildSourceLanguageOptions,
	buildTargetLanguageOptions,
} from '@/shared/languages';
import { LanguageBar } from '@/widgets/language-bar';
import { PopupHeader } from '@/widgets/popup-header';
import { TranslationCards } from '@/widgets/translation-cards';

import { useLanguagePair } from './lib/use-language-pair';

import './app.css';

const AUTO_DETECT_OPTION = { value: AUTO_SOURCE, label: 'Auto-detect' };

function App() {
	const pair = useLanguagePair();
	const [sourceText, setSourceText] = useState('');

	const sourceOptions = [AUTO_DETECT_OPTION, ...buildSourceLanguageOptions(pair.languagePairs)];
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
				onSwap={pair.swapLanguages}
			/>

			<TranslationCards
				sourceText={sourceText}
				onSourceTextChange={setSourceText}
				translatedText=""
			/>
		</div>
	);
}

export default App;
