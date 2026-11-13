import { Card } from '@/shared/ui';

import { CopyTextButton } from './CopyTextButton';

import './translation-cards.css';

export interface TranslationCardsProps {
	sourceText: string;
	onSourceTextChange: (text: string) => void;
	translatedText: string;
}

export function TranslationCards({
	sourceText,
	onSourceTextChange,
	translatedText,
}: TranslationCardsProps) {
	return (
		<div className="gl-translation-cards">
			<Card className="gl-translation-cards__card">
				<textarea
					className="gl-translation-cards__input"
					value={sourceText}
					placeholder="Type or paste text"
					aria-label="Text to translate"
					onChange={(event) => onSourceTextChange(event.target.value)}
				/>

				<div className="gl-translation-cards__footer">
					<CopyTextButton text={sourceText} label="Copy source text" disabled={!sourceText} />
				</div>
			</Card>

			<Card className="gl-translation-cards__card gl-translation-cards__card--translated">
				{translatedText ? (
					<p className="gl-translation-cards__text">{translatedText}</p>
				) : (
					<p className="gl-translation-cards__placeholder">Translation will appear here</p>
				)}

				<div className="gl-translation-cards__footer">
					<CopyTextButton
						text={translatedText}
						label="Copy translated text"
						disabled={!translatedText}
					/>
				</div>
			</Card>
		</div>
	);
}
