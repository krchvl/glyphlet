import { Card } from '@/shared/ui';

import { CopyTextButton } from './CopyTextButton';

import './translation-cards.css';

export interface TranslationCardsProps {
	sourceText: string;
	translatedText: string;
}

export function TranslationCards({ sourceText, translatedText }: TranslationCardsProps) {
	return (
		<div className="gl-translation-cards">
			<Card className="gl-translation-cards__card">
				<p className="gl-translation-cards__text">{sourceText}</p>

				<div className="gl-translation-cards__footer">
					<CopyTextButton text={sourceText} label="Copy source text" />
				</div>
			</Card>

			<Card className="gl-translation-cards__card gl-translation-cards__card--translated">
				<p className="gl-translation-cards__text">{translatedText}</p>

				<div className="gl-translation-cards__footer">
					<CopyTextButton text={translatedText} label="Copy translated text" />
				</div>
			</Card>
		</div>
	);
}
