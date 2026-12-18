import type { ReactNode } from 'react';
import { memo, useEffect, useRef, useState } from 'react';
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

export const ProgressIsland = memo(function ProgressIsland({
	textDownload,
	pageProgress,
}: {
	textDownload: ModelDownloadProgress | null;
	pageProgress: PageProgress | null;
}) {
	const visible = textDownload !== null || pageProgress !== null;
	const itemCount = Number(textDownload !== null) + Number(pageProgress !== null);
	const [collapsed, setCollapsed] = useState(false);
	const [previousVisible, setPreviousVisible] = useState(visible);
	const collapseTimer = useRef<number | null>(null);

	if (visible !== previousVisible) {
		setPreviousVisible(visible);

		if (visible) {
			setCollapsed(false);
		}
	}

	useEffect(() => {
		if (!visible) {
			return;
		}

		collapseTimer.current = window.setTimeout(() => setCollapsed(true), 2400);

		return () => {
			if (collapseTimer.current !== null) {
				window.clearTimeout(collapseTimer.current);
			}
		};
	}, [visible]);

	function expandIsland() {
		if (collapseTimer.current !== null) {
			window.clearTimeout(collapseTimer.current);
			collapseTimer.current = null;
		}

		setCollapsed(false);
	}

	function scheduleCollapse() {
		if (!visible || collapseTimer.current !== null) {
			return;
		}

		collapseTimer.current = window.setTimeout(() => {
			setCollapsed(true);
			collapseTimer.current = null;
		}, 2400);
	}

	return (
		<div className="gl-progress-island-slot" aria-live="polite" aria-atomic="false">
			<div
				className="gl-progress-island"
				data-state={!visible ? 'hidden' : collapsed ? 'collapsed' : 'active'}
				data-count={itemCount}
				onPointerEnter={expandIsland}
				onPointerLeave={scheduleCollapse}
				onFocus={expandIsland}
				onBlur={scheduleCollapse}
			>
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
});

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
