import type { ModelDownloadProgress } from '@/entrypoints/popup/lib/use-text-translation';
import { getLanguageInfo } from '@/shared/languages';
import { Trash2 } from 'lucide-react';

import { Card, IconButton, ProgressBar, cx } from '@/shared/ui';

import { CopyTextButton } from './CopyTextButton';

import './translation-cards.css';

const LIMIT_WARNING_RATIO = 0.9;

export interface TranslationCardsProps {
	downloadProgress?: ModelDownloadProgress | null;
	sourceText: string;
	onSourceTextChange: (text: string) => void;
	translatedText: string;
	statusMessage?: string | null;
	statusTone?: 'neutral' | 'error';
	maxSourceLength?: number;
	onRetry?: () => void;
}

export function TranslationCards({
	sourceText,
	onSourceTextChange,
	translatedText,
	downloadProgress = null,
	statusMessage = null,
	statusTone = 'neutral',
	maxSourceLength,
	onRetry,
}: TranslationCardsProps) {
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
					placeholder="Type or paste text"
					aria-label="Text to translate"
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
							label="Clear text"
							onClick={() => onSourceTextChange('')}
						/>
					)}

					<CopyTextButton text={sourceText} label="Copy source text" disabled={!sourceText} />
				</div>
			</Card>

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
					<p className="gl-translation-cards__placeholder">Translation will appear here</p>
				)}

				{downloadProgress && (
					<div className="gl-translation-cards__download" role="status">
						<span>
							Downloading {getLanguageInfo(downloadProgress.sourceLanguage).name} →{' '}
							{getLanguageInfo(downloadProgress.targetLanguage).name}…
						</span>
						{downloadProgress.percentage !== undefined && (
							<span> {downloadProgress.percentage}%</span>
						)}
						<ProgressBar value={downloadProgress.percentage} />
					</div>
				)}
				<div className="gl-translation-cards__footer">
					{retryVisible && (
						<button type="button" className="gl-translation-cards__retry" onClick={onRetry}>
							Try again
						</button>
					)}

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
