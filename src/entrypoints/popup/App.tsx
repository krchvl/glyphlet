import { useState } from 'react';

import { AUTO_DETECT_VALUE, LanguageBar } from '@/widgets/language-bar';
import { PopupHeader } from '@/widgets/popup-header';
import { TranslationCards } from '@/widgets/translation-cards';

import { listDemoLanguageOptions } from './lib/languages';

import './app.css';

const languageOptions = listDemoLanguageOptions();

const sourceOptions = [{ value: AUTO_DETECT_VALUE, label: 'Auto-detect' }, ...languageOptions];

function App() {
	const [sourceLanguage, setSourceLanguage] = useState('ru');
	const [targetLanguage, setTargetLanguage] = useState('en');
	const [sourceText, setSourceText] = useState('');

	function handleSwap() {
		setSourceLanguage(targetLanguage);
		setTargetLanguage(sourceLanguage);
	}

	return (
		<div className="popup">
			<PopupHeader />

			<LanguageBar
				sourceValue={sourceLanguage}
				targetValue={targetLanguage}
				sourceOptions={sourceOptions}
				targetOptions={languageOptions}
				onSourceChange={setSourceLanguage}
				onTargetChange={setTargetLanguage}
				onSwap={handleSwap}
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
