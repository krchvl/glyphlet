import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { getLanguageInfo } from '@/shared/languages';
import { ProgressBar } from '@/shared/ui';
import type { ModelDownloadProgress } from '@/entrypoints/popup/lib/use-text-translation';
import { Download, Languages, RotateCcw } from 'lucide-react';

import './progress-island.css';

type PageProgress = {
	phase: 'preparing' | 'downloading' | 'restoring';
	sourceLanguage: string;
	targetLanguage: string;
};

export function ProgressIsland({
	textDownload,
	pageProgress,
}: {
	textDownload: ModelDownloadProgress | null;
	pageProgress: PageProgress | null;
}) {
	const visible = textDownload !== null || pageProgress !== null;
	const itemCount = Number(textDownload !== null) + Number(pageProgress !== null);
	const [state, setState] = useState<'hidden' | 'active' | 'complete'>('hidden');
	const wasVisible = useRef(false);

	useEffect(() => {
		if (visible || !wasVisible.current) {
			wasVisible.current = visible;
			return;
		}

		wasVisible.current = false;
		const completeTimer = window.setTimeout(() => setState('complete'), 30);
		const hideTimer = window.setTimeout(() => setState('hidden'), 880);

		return () => {
			window.clearTimeout(completeTimer);
			window.clearTimeout(hideTimer);
		};
	}, [visible]);

	const displayState = visible ? 'active' : state;

	return (
		<div className="gl-progress-island-slot" aria-live="polite" aria-atomic="false">
			<div className="gl-progress-island" data-state={displayState} data-count={itemCount}>
				<span className="gl-progress-island__completion-dot" aria-hidden="true" />
				{textDownload && (
					<ProgressItem
						key="text-download"
						activity="download"
						icon={<Download size={14} aria-hidden="true" />}
						title="Downloading models"
						description={`${getLanguageInfo(textDownload.sourceLanguage).name} → ${getLanguageInfo(textDownload.targetLanguage).name}`}
						value={textDownload.percentage}
					/>
				)}
				{pageProgress && (
					<ProgressItem
						key="page-progress"
						activity={pageProgress.phase}
						icon={
							pageProgress.phase === 'restoring' ? (
								<RotateCcw size={14} aria-hidden="true" />
							) : pageProgress.phase === 'downloading' ? (
								<Download size={14} aria-hidden="true" />
							) : (
								<Languages size={14} aria-hidden="true" />
							)
						}
						title={
							pageProgress.phase === 'preparing'
								? 'Preparing page'
								: pageProgress.phase === 'downloading'
									? 'Downloading resources'
									: 'Restoring page'
						}
						description={`${getLanguageInfo(pageProgress.sourceLanguage).name} → ${getLanguageInfo(pageProgress.targetLanguage).name}`}
					/>
				)}
			</div>
		</div>
	);
}

function ProgressItem({
	icon,
	activity,
	title,
	description,
	value,
}: {
	icon: ReactNode;
	activity: 'download' | 'preparing' | 'downloading' | 'restoring';
	title: string;
	description: string;
	value?: number;
}) {
	return (
		<div className="gl-progress-island__item" role="status" aria-busy="true">
			<span className="gl-progress-island__icon" data-activity={activity} aria-hidden="true">
				{icon}
			</span>
			<div className="gl-progress-island__body">
				<div className="gl-progress-island__heading">
					<span className="gl-progress-island__title">{title}</span>
					{value !== undefined && (
						<span className="gl-progress-island__value">{Math.round(value)}%</span>
					)}
				</div>
				<span className="gl-progress-island__description">{description}</span>
				<ProgressBar tone="dark" value={value} />
			</div>
		</div>
	);
}
