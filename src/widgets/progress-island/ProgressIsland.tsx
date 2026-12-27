import type { JSX, ReactNode } from 'react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, Download, Languages, RotateCcw, X } from 'lucide-react';

import { getLanguageInfo } from '@/shared/languages';
import { useLocale, useT } from '@/shared/i18n/react';
import { ProgressBar, cx } from '@/shared/ui';
import type { ModelDownloadProgress } from '@/entrypoints/popup/lib/use-text-translation';
import type { ModelDownloadFailure } from '@/entrypoints/popup/lib/use-model-download-progress';

import './progress-island.css';

type PageProgress = {
	phase: 'preparing' | 'downloading' | 'restoring';
	sourceLanguage: string;
	targetLanguage: string;
};

type Activity = 'download' | 'translating' | 'preparing' | 'downloading' | 'restoring' | 'error';

type LeavingItem =
	{ kind: 'download'; failure: ModelDownloadFailure } | { kind: 'text'; message: string };

// A short text returns before the eye can register an island; only a request that is
// still running after this delay is reported.
const TEXT_TRANSLATION_NOTICE_DELAY_MS = 300;

// Matches the leaving transition of an error item; the report is dropped once it has played.
const ERROR_LEAVE_MS = 220;

export const ProgressIsland = memo(function ProgressIsland({
	textDownload,
	pageProgress,
	textProgress,
	textError,
	downloadFailure,
	onDismissDownloadFailure,
}: {
	textDownload: ModelDownloadProgress | null;
	pageProgress: PageProgress | null;
	textProgress: { sourceLanguage: string; targetLanguage: string } | null;
	textError: string | null;
	downloadFailure: ModelDownloadFailure | null;
	onDismissDownloadFailure: () => void;
}) {
	const t = useT();
	const locale = useLocale();
	const pairLabel = useCallback(
		(sourceLanguage: string, targetLanguage: string) =>
			t('progress.pair', {
				source: getLanguageInfo(sourceLanguage, locale).name,
				target: getLanguageInfo(targetLanguage, locale).name,
			}),
		[t, locale],
	);
	const [textPending, setTextPending] = useState(textProgress !== null);
	const [textRequestSequence, setTextRequestSequence] = useState(0);
	const [textProgressVisible, setTextProgressVisible] = useState(false);
	const [collapsed, setCollapsed] = useState(false);
	const [previousVisible, setPreviousVisible] = useState(false);
	// The item whose dismiss button was pressed stays rendered while its leaving transition
	// plays. It is matched to the current props, so an error that replaces it meanwhile is
	// never dismissed by the pending timer.
	const [leaving, setLeaving] = useState<LeavingItem | null>(null);
	const [dismissedTextError, setDismissedTextError] = useState<string | null>(null);
	const collapseTimer = useRef<number | null>(null);
	const dismissTimer = useRef<number | null>(null);

	function clearDismissTimer() {
		if (dismissTimer.current !== null) {
			window.clearTimeout(dismissTimer.current);
			dismissTimer.current = null;
		}
	}

	function startLeaving(item: LeavingItem, onLeft: () => void) {
		if (dismissTimer.current !== null) {
			return;
		}

		setLeaving(item);
		dismissTimer.current = window.setTimeout(() => {
			dismissTimer.current = null;
			setLeaving(null);
			onLeft();
		}, ERROR_LEAVE_MS);
	}

	const dismissDownloadFailure = () =>
		downloadFailure !== null &&
		startLeaving({ kind: 'download', failure: downloadFailure }, onDismissDownloadFailure);

	const dismissTextError = () =>
		textError !== null &&
		startLeaving({ kind: 'text', message: textError }, () => setDismissedTextError(textError));

	if ((textProgress !== null) !== textPending) {
		setTextPending(textProgress !== null);
		setTextProgressVisible(false);

		if (textProgress !== null) {
			setTextRequestSequence((sequence) => sequence + 1);
		}
	}

	useEffect(() => {
		if (!textPending) {
			return;
		}

		const timer = window.setTimeout(
			() => setTextProgressVisible(true),
			TEXT_TRANSLATION_NOTICE_DELAY_MS,
		);

		return () => window.clearTimeout(timer);
	}, [textPending, textRequestSequence]);

	useEffect(() => clearDismissTimer, []);

	const leavingIsCurrent =
		leaving === null ||
		(leaving.kind === 'download'
			? leaving.failure === downloadFailure
			: leaving.message === textError);

	useEffect(() => {
		if (!leavingIsCurrent) {
			clearDismissTimer();
		}
	}, [downloadFailure, textError, leavingIsCurrent]);

	// A dismissed translation error stays out of the island while the translation keeps
	// failing with the same message; any other state lets the next error through.
	if (textError === null && dismissedTextError !== null) {
		setDismissedTextError(null);
	}

	const textErrorShown = textError !== null && textError !== dismissedTextError;
	const downloadFailureLeaving =
		leaving?.kind === 'download' && leaving.failure === downloadFailure;
	const textErrorLeaving = leaving?.kind === 'text' && leaving.message === textError;
	const items = [
		textErrorShown && (
			<ProgressItem
				key="text-error"
				activity="error"
				icon={<CircleAlert size={14} aria-hidden="true" />}
				title={t('error.translationFailed')}
				description={textError}
				onDismiss={dismissTextError}
				leaving={textErrorLeaving}
			/>
		),
		downloadFailure !== null && (
			<ProgressItem
				key="download-failure"
				activity="error"
				icon={<CircleAlert size={14} aria-hidden="true" />}
				title={t(downloadFailure.title)}
				description={pairLabel(downloadFailure.sourceLanguage, downloadFailure.targetLanguage)}
				onDismiss={dismissDownloadFailure}
				leaving={downloadFailureLeaving}
			/>
		),
		textProgress !== null && textProgressVisible && (
			<ProgressItem
				key="text-progress"
				activity="translating"
				icon={<Languages size={14} aria-hidden="true" />}
				title={t('progress.translatingText')}
				description={pairLabel(textProgress.sourceLanguage, textProgress.targetLanguage)}
			/>
		),
		textDownload !== null && (
			<ProgressItem
				key="text-download"
				activity="download"
				icon={<Download size={14} aria-hidden="true" />}
				title={t('progress.downloadingModels')}
				description={pairLabel(textDownload.sourceLanguage, textDownload.targetLanguage)}
				value={textDownload.percentage}
			/>
		),
		pageProgress !== null && (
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
						? t('progress.preparingPage')
						: pageProgress.phase === 'downloading'
							? t('progress.downloadingPage')
							: t('progress.restoringPage')
				}
				description={pairLabel(pageProgress.sourceLanguage, pageProgress.targetLanguage)}
			/>
		),
	].filter((item): item is JSX.Element => item !== false);

	// An error being dismissed is already on its way out: when it is the last item the island
	// starts hiding with it instead of waiting as an empty dark box for its transition.
	const visible = items.length > (leavingIsCurrent && leaving !== null ? 1 : 0);
	const hasError = textErrorShown || downloadFailure !== null;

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
				data-count={items.length}
				data-error={hasError ? 'true' : undefined}
				onPointerEnter={expandIsland}
				onPointerLeave={scheduleCollapse}
				onFocus={expandIsland}
				onBlur={scheduleCollapse}
			>
				{items}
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
	onDismiss,
	leaving,
}: {
	icon: ReactNode;
	activity: Activity;
	title: string;
	description: string;
	value?: number;
	onDismiss?: () => void;
	leaving?: boolean;
}) {
	const t = useT();
	const error = activity === 'error';

	return (
		<div
			className={cx(
				'gl-progress-island__item',
				error && 'gl-progress-island__item--error',
				leaving && 'gl-progress-island__item--leaving',
			)}
			role={error ? 'alert' : 'status'}
			aria-busy={error ? undefined : true}
		>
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
				{!error && <ProgressBar tone="dark" value={value} />}
			</div>
			{onDismiss !== undefined && (
				<button
					type="button"
					className="gl-progress-island__dismiss"
					aria-label={t('progress.dismissOne', { title })}
					onClick={onDismiss}
				>
					<X size={14} aria-hidden="true" />
				</button>
			)}
		</div>
	);
}
