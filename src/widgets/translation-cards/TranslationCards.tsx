import { memo } from 'react';
import { Trash2 } from 'lucide-react';

import { useT } from '@/shared/i18n/react';
import { Card, IconButton, cx } from '@/shared/ui';

import { CopyTextButton } from './CopyTextButton';

import './translation-cards.css';

const LIMIT_WARNING_RATIO = 0.9;

export interface TranslationCardsProps {
	sourceText: string;
	onSourceTextChange: (text: string) => void;
	translatedText: string;
	statusMessage?: string | null;
	statusTone?: 'neutral' | 'error';
	maxSourceLength?: number;
	onRetry?: () => void;
}

export const TranslationCards = memo(function TranslationCards({
	sourceText,
	onSourceTextChange,
	translatedText,
	statusMessage = null,
	statusTone = 'neutral',
	maxSourceLength,
	onRetry,
}: TranslationCardsProps) {
	const t = useT();
	const retryVisible = statusTone === 'error' && onRetry !== undefined;
	const counterVisible = maxSourceLength !== undefined && sourceText.length > 0;
	const nearLimit =
		maxSourceLength !== undefined && sourceText.length >= maxSourceLength * LIMIT_WARNING_RATIO;

	return (
		<div className="gl-translation-cards">
			<Card className="gl-translation-cards__card">
				<textarea
					className="gl-translation-cards__input"
					value={sourceText}
					placeholder={t('text.placeholder')}
					aria-label={t('text.sourceAria')}
					maxLength={maxSourceLength}
					onChange={(event) => onSourceTextChange(event.target.value)}
				/>

				<div className="gl-translation-cards__footer">
					{counterVisible && (
						<span
							className={cx(
								'gl-translation-cards__counter',
								nearLimit && 'gl-translation-cards__counter--limit',
							)}
						>
							{sourceText.length} / {maxSourceLength}
						</span>
					)}

					{sourceText.length > 0 && (
						<IconButton
							tone="danger"
							icon={<Trash2 size={16} />}
							label={t('text.clear')}
							onClick={() => onSourceTextChange('')}
						/>
					)}

					<CopyTextButton text={sourceText} label={t('text.copySource')} disabled={!sourceText} />
				</div>
			</Card>

			<TranslatedCard
				translatedText={translatedText}
				statusMessage={statusMessage}
				statusTone={statusTone}
				retryVisible={retryVisible}
				onRetry={onRetry}
			/>
		</div>
	);
});

const TranslatedCard = memo(function TranslatedCard({
	translatedText,
	statusMessage,
	statusTone,
	retryVisible,
	onRetry,
}: {
	translatedText: string;
	statusMessage: string | null;
	statusTone: 'neutral' | 'error';
	retryVisible: boolean;
	onRetry?: () => void;
}) {
	const t = useT();

	return (
		<Card className="gl-translation-cards__card gl-translation-cards__card--translated">
			{translatedText ? (
				<p className="gl-translation-cards__text" role="status" aria-live="polite">
					{translatedText}
				</p>
			) : statusMessage ? (
				<p
					className={
						statusTone === 'error'
							? 'gl-translation-cards__placeholder gl-translation-cards__placeholder--error'
							: 'gl-translation-cards__placeholder'
					}
					role={statusTone === 'error' ? 'alert' : 'status'}
					aria-live={statusTone === 'error' ? 'assertive' : 'polite'}
				>
					{statusMessage}
				</p>
			) : (
				<p className="gl-translation-cards__placeholder">{t('text.empty')}</p>
			)}

			<div className="gl-translation-cards__footer">
				{retryVisible && (
					<button type="button" className="gl-translation-cards__retry" onClick={onRetry}>
						{t('text.tryAgain')}
					</button>
				)}

				<CopyTextButton
					text={translatedText}
					label={t('text.copyTranslation')}
					disabled={!translatedText}
				/>
			</div>
		</Card>
	);
});
