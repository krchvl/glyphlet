import { LoaderCircle } from 'lucide-react';

import { getLanguageInfo } from '@/shared/languages';
import { ProgressBar } from '@/shared/ui';

import type { ModelDownloadProgress } from './lib/use-text-translation';

import './model-download-pill.css';

export function ModelDownloadPill({ progress }: { progress: ModelDownloadProgress }) {
	const source = getLanguageInfo(progress.sourceLanguage).name;
	const target = getLanguageInfo(progress.targetLanguage).name;
	const percentage = progress.percentage;

	return (
		<div className="popup__download-pill" role="status" aria-live="polite">
			<LoaderCircle size={16} className="popup__download-pill__spinner" aria-hidden="true" />

			<div className="popup__download-pill__content">
				<div className="popup__download-pill__line">
					<span className="popup__download-pill__label">
						Downloading {source} → {target}…
					</span>

					{percentage !== undefined && (
						<span className="popup__download-pill__percent" aria-hidden="true">
							{percentage}%
						</span>
					)}
				</div>

				<ProgressBar value={percentage} className="popup__download-pill__bar" />
			</div>
		</div>
	);
}
