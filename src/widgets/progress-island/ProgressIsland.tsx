import type { JSX, ReactNode } from 'react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Check, CircleAlert, Download, Languages, RotateCcw, X } from 'lucide-react';

import { capitalizeLanguageName, getLanguageInfo } from '@/shared/languages';
import { useLocale, useT } from '@/shared/i18n/react';
import type { Locale } from '@/shared/i18n/types';
import { ProgressBar, cx } from '@/shared/ui';
import type { ModelDownloadProgress } from '@/entrypoints/popup/lib/use-text-translation';
import type { ModelDownloadFailure } from '@/entrypoints/popup/lib/use-model-download-progress';

import './progress-island.css';

type PageProgress = {
	phase: 'preparing' | 'downloading' | 'restoring';
	sourceLanguage: string;
	targetLanguage: string;
};

type Activity =
	'download' | 'translating' | 'preparing' | 'downloading' | 'restoring' | 'success' | 'error';

type LeavingItem =
	{ kind: 'download'; failure: ModelDownloadFailure } | { kind: 'text'; message: string };

// A short text returns before the eye can register an island; only a request that is
// still running after this delay is reported.
const TEXT_TRANSLATION_NOTICE_DELAY_MS = 300;

// Matches the leaving transition of a dismissed item; the item is dropped once it has played.
const ITEM_LEAVE_MS = 220;

// A completion notice reports something that already happened, so unlike an
// error it hides itself. The delay is long enough to read one line.
const NOTICE_VISIBLE_MS = 2200;

export const ProgressIsland = memo(function ProgressIsland({
	textDownload,
	pageProgress,
	textProgress,
	textError,
	downloadFailure,
	onDismissDownloadFailure,
	languageNotice,
	onDismissLanguageNotice,
}: {
	textDownload: ModelDownloadProgress | null;
	pageProgress: PageProgress | null;
	textProgress: { sourceLanguage: string; targetLanguage: string } | null;
	textError: string | null;
	downloadFailure: ModelDownloadFailure | null;
	onDismissDownloadFailure: () => void;
	languageNotice: Locale | null;
	onDismissLanguageNotice: () => void;
}) {
	const t = useT();
	const locale = useLocale();
	const pairLabel = useCallback(
		(sourceLanguage: string, targetLanguage: string) =>
			t('progress.pair', {
				source: capitalizeLanguageName(getLanguageInfo(sourceLanguage, locale).name),
				target: capitalizeLanguageName(getLanguageInfo(targetLanguage, locale).name),
			}),
		[t, locale],
	);
	// A batch download has no single pair to name; it reports how many languages
	// it installs instead.
	const batchLabel = useCallback(
		(languages: readonly string[]) => t('progress.languages', { count: languages.length }),
		[t],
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
	// The locale whose notice is fading out, rather than a flag: a notice that arrives while
	// the previous one leaves simply does not match it, so it renders as the current one.
	const [noticeLeavingLocale, setNoticeLeavingLocale] = useState<Locale | null>(null);
	const collapseTimer = useRef<number | null>(null);
	const dismissTimer = useRef<number | null>(null);
	const noticeLeaveTimer = useRef<number | null>(null);
	// The notice's callbacks are not part of its timers, so the latest identity lives here.
	const dismissNoticeRef = useRef(onDismissLanguageNotice);
	// A leave timer only clears the notice it saw: one that fires after a newer notice has
	// replaced it must not dismiss the replacement.
	const languageNoticeRef = useRef(languageNotice);

	function clearDismissTimer() {
		if (dismissTimer.current !== null) {
			window.clearTimeout(dismissTimer.current);
			dismissTimer.current = null;
		}
	}

	function clearNoticeLeaveTimer() {
		if (noticeLeaveTimer.current !== null) {
			window.clearTimeout(noticeLeaveTimer.current);
			noticeLeaveTimer.current = null;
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
		}, ITEM_LEAVE_MS);
	}

	const dismissDownloadFailure = () =>
		downloadFailure !== null &&
		startLeaving({ kind: 'download', failure: downloadFailure }, onDismissDownloadFailure);

	const dismissTextError = () =>
		textError !== null &&
		startLeaving({ kind: 'text', message: textError }, () => setDismissedTextError(textError));

	// The notice is a completion report rather than a failure, so it keeps its own leaving
	// state: an error fading out at the same moment must not swallow it or clear it early.
	useEffect(() => {
		dismissNoticeRef.current = onDismissLanguageNotice;
	}, [onDismissLanguageNotice]);

	useEffect(() => {
		languageNoticeRef.current = languageNotice;
	}, [languageNotice]);

	const startNoticeLeaving = useCallback((locale: Locale) => {
		if (noticeLeaveTimer.current !== null) {
			return;
		}

		setNoticeLeavingLocale(locale);
		noticeLeaveTimer.current = window.setTimeout(() => {
			noticeLeaveTimer.current = null;
			setNoticeLeavingLocale(null);

			if (languageNoticeRef.current === locale) {
				dismissNoticeRef.current();
			}
		}, ITEM_LEAVE_MS);
	}, []);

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
	useEffect(() => clearNoticeLeaveTimer, []);

	// The notice is a completion report, so it hides itself instead of waiting to be
	// dismissed; it leaves through the same transition as an error.
	useEffect(() => {
		if (languageNotice === null) {
			return;
		}

		const timer = window.setTimeout(() => startNoticeLeaving(languageNotice), NOTICE_VISIBLE_MS);

		return () => window.clearTimeout(timer);
	}, [languageNotice, startNoticeLeaving]);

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
	const noticeLeaving = languageNotice !== null && languageNotice === noticeLeavingLocale;
	const items = [
		languageNotice !== null && (
			<ProgressItem
				key="language-notice"
				activity="success"
				icon={<Check size={14} aria-hidden="true" />}
				title={t('progress.interfaceLanguageChanged')}
				description={capitalizeLanguageName(
					getLanguageInfo(languageNotice, languageNotice).nativeName,
				)}
				onDismiss={() => startNoticeLeaving(languageNotice)}
				leaving={noticeLeaving}
			/>
		),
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
				description={
					downloadFailure.languages !== undefined
						? batchLabel(downloadFailure.languages)
						: pairLabel(downloadFailure.sourceLanguage, downloadFailure.targetLanguage)
				}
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
				description={
					textDownload.languages !== undefined
						? batchLabel(textDownload.languages)
						: pairLabel(textDownload.sourceLanguage, textDownload.targetLanguage)
				}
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

	// An item being dismissed is already on its way out: when it is the last one the island
	// starts hiding with it instead of waiting as an empty dark box for its transition.
	const leavingCount = (leavingIsCurrent && leaving !== null ? 1 : 0) + (noticeLeaving ? 1 : 0);
	const visible = items.length > leavingCount;
	const hasError = textErrorShown || downloadFailure !== null;
	const hasNotice = languageNotice !== null;

	if (visible !== previousVisible) {
		setPreviousVisible(visible);

		if (visible) {
			setCollapsed(false);
		}
	}

	useEffect(() => {
		if (!visible || hasNotice) {
			return;
		}

		collapseTimer.current = window.setTimeout(() => setCollapsed(true), 2400);

		return () => {
			if (collapseTimer.current !== null) {
				window.clearTimeout(collapseTimer.current);
			}
		};
	}, [visible, hasNotice]);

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
		<div
			className="gl-progress-island-slot"
			data-raised={hasNotice ? 'true' : undefined}
			aria-live="polite"
			aria-atomic="false"
		>
			<div
				className="gl-progress-island"
				data-state={!visible ? 'hidden' : collapsed ? 'collapsed' : 'active'}
				data-count={items.length}
				data-error={hasError ? 'true' : undefined}
				data-notice={hasNotice ? 'true' : undefined}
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
	const settled = activity === 'success';

	return (
		<div
			className={cx(
				'gl-progress-island__item',
				error && 'gl-progress-island__item--error',
				settled && 'gl-progress-island__item--success',
				leaving && 'gl-progress-island__item--leaving',
			)}
			role={error ? 'alert' : 'status'}
			aria-busy={error || settled ? undefined : true}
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
				{!error && !settled && <ProgressBar tone="dark" value={value} />}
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
