import { useState } from 'react';
import { ArrowRight, Check, HardDrive, Plus, Trash2 } from 'lucide-react';

import { useLocale, useT } from '@/shared/i18n/react';
import type { MessageKey } from '@/shared/i18n/catalogs/en';
import { Button, IconButton } from '@/shared/ui';
import { formatBytes, formatInstalledDate } from '@/shared/format';
import { capitalizeLanguageName, getLanguageInfo, pairKey } from '@/shared/languages';
import type { LanguageOption } from '@/shared/languages';
import type { DefaultLanguages } from '@/shared/settings';
import type {
	CatalogPairStatus,
	ModelCancelPairDownloadResult,
	ModelCheckResult,
	ModelDeletePairResult,
	ModelDownloadResult,
} from '@/shared/messaging';

import { AddModelsDialog } from './AddModelsDialog';
import type { ModelDownloadStart } from './AddModelsDialog';

export interface ModelsSectionProps {
	pairStatuses: Record<string, CatalogPairStatus>;
	languageOptions: LanguageOption[];
	defaults: DefaultLanguages;
	onDeletePair?: (
		sourceLanguage: string,
		targetLanguage: string,
		force?: boolean,
	) => Promise<ModelDeletePairResult>;
	onCancelPairDownload?: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<ModelCancelPairDownloadResult>;
	onRefreshPairStatuses?: () => Promise<void>;
	onSelect?: (sourceLanguage: string, targetLanguage: string) => void;
	checkModel?: (modelId: string) => Promise<ModelCheckResult>;
	downloadModel?: (modelId: string) => Promise<ModelDownloadResult>;
	onDownloadsStarted?: (download: ModelDownloadStart) => void;
	onAlreadyDownloaded?: (sourceLanguage: string, targetLanguage: string) => void;
}

type RowPhase = 'idle' | 'pending' | 'error';

const DELETION_ERROR_KEY: MessageKey = 'models.deleteFailed';
const CANCELLATION_ERROR_KEY: MessageKey = 'models.cancelFailed';

export function ModelsSection({
	pairStatuses,
	languageOptions,
	defaults,
	onDeletePair,
	onCancelPairDownload,
	onRefreshPairStatuses,
	onSelect,
	checkModel,
	downloadModel,
	onDownloadsStarted,
	onAlreadyDownloaded,
}: ModelsSectionProps) {
	const t = useT();
	const [addOpen, setAddOpen] = useState(false);
	const rows = Object.values(pairStatuses).filter(
		(status) =>
			status.status === 'installed' ||
			status.status === 'loaded' ||
			status.status === 'downloading',
	);
	const canAddModels = checkModel !== undefined && downloadModel !== undefined;

	return (
		<section className="gl-popup-section" aria-label={t('models.title')}>
			<h2 className="gl-popup-section__title">{t('models.title')}</h2>

			<p className="gl-popup-section__text">{t('models.description')}</p>

			{canAddModels && (
				<div className="gl-keep-words__actions gl-model-actions">
					<Button variant="secondary" fullWidth onClick={() => setAddOpen(true)}>
						<Plus size={16} aria-hidden="true" />
						{t('models.add')}
					</Button>
				</div>
			)}

			{rows.length === 0 && <p className="gl-popup-section__empty">{t('models.empty')}</p>}

			{rows.map((status) => (
				<ModelRow
					key={pairKey(status.sourceLanguage, status.targetLanguage)}
					status={status}
					onDeletePair={onDeletePair}
					onCancelPairDownload={onCancelPairDownload}
					onRefreshPairStatuses={onRefreshPairStatuses}
					onSelect={onSelect}
				/>
			))}

			{canAddModels && (
				<AddModelsDialog
					open={addOpen}
					pairStatuses={pairStatuses}
					languageOptions={languageOptions}
					defaults={defaults}
					checkModel={checkModel}
					downloadModel={downloadModel}
					onDownloadsStarted={(download) => onDownloadsStarted?.(download)}
					onStarted={() => void onRefreshPairStatuses?.()}
					onAlreadyDownloaded={(sourceLanguage, targetLanguage) =>
						onAlreadyDownloaded?.(sourceLanguage, targetLanguage)
					}
					onClose={() => setAddOpen(false)}
				/>
			)}
		</section>
	);
}

function modelRowMeta(
	status: CatalogPairStatus,
	t: ReturnType<typeof useT>,
	locale: string,
): string[] {
	const lines: string[] = [];

	if (status.viaLanguage !== undefined) {
		lines.push(t('models.via', { language: getLanguageInfo(status.viaLanguage, locale).name }));
	}

	if (status.installedBytes !== undefined) {
		lines.push(formatBytes(status.installedBytes, locale));
	}

	if (status.installedAt !== undefined) {
		lines.push(t('models.downloaded', { date: formatInstalledDate(status.installedAt, locale) }));
	}

	return lines;
}

function ModelRow({
	status,
	onDeletePair,
	onCancelPairDownload,
	onRefreshPairStatuses,
	onSelect,
}: {
	status: CatalogPairStatus;
	onDeletePair: ModelsSectionProps['onDeletePair'];
	onCancelPairDownload: ModelsSectionProps['onCancelPairDownload'];
	onRefreshPairStatuses: ModelsSectionProps['onRefreshPairStatuses'];
	onSelect: ModelsSectionProps['onSelect'];
}) {
	const t = useT();
	const locale = useLocale();
	const [phase, setPhase] = useState<RowPhase>('idle');
	const [message, setMessage] = useState<MessageKey | null>(null);

	const source = capitalizeLanguageName(getLanguageInfo(status.sourceLanguage, locale).name);
	const target = capitalizeLanguageName(getLanguageInfo(status.targetLanguage, locale).name);

	async function handleDelete() {
		if (onDeletePair === undefined) {
			return;
		}

		if (phase === 'pending') {
			return;
		}

		setPhase('pending');
		setMessage(null);

		try {
			const result = await onDeletePair(status.sourceLanguage, status.targetLanguage, true);

			if (result.failedModelIds.length > 0) {
				setMessage(DELETION_ERROR_KEY);
				setPhase('error');

				return;
			}

			await onRefreshPairStatuses?.();

			setMessage(null);
			setPhase('idle');
		} catch {
			setMessage(DELETION_ERROR_KEY);
			setPhase('error');
		}
	}

	async function handleCancel() {
		if (onCancelPairDownload === undefined) {
			return;
		}

		setPhase('pending');
		setMessage(null);

		try {
			await onCancelPairDownload(status.sourceLanguage, status.targetLanguage);
		} catch {
			setMessage(CANCELLATION_ERROR_KEY);
			setPhase('error');

			return;
		}

		setPhase('idle');
	}

	const busy = phase === 'pending';

	function handleSelect() {
		if (busy || onSelect === undefined) {
			return;
		}

		onSelect(status.sourceLanguage, status.targetLanguage);
	}

	return (
		<div className="gl-popup-section__row gl-popup-section__row--model">
			<button
				type="button"
				className="gl-popup-section__row-text gl-model-card__clickable"
				disabled={busy || onSelect === undefined}
				onClick={handleSelect}
			>
				<span className="gl-popup-section__row-title gl-model-card__direction">
					{source}
					<ArrowRight size={14} aria-hidden="true" />
					{target}
				</span>

				<span className={`gl-model-card__status gl-model-card__status--${status.status}`}>
					{status.status === 'loaded' ? (
						<Check size={12} aria-hidden="true" />
					) : (
						<HardDrive size={12} aria-hidden="true" />
					)}
					{status.status === 'loaded'
						? t('models.ready')
						: status.status === 'downloading'
							? t('models.downloading')
							: t('models.status.installed')}
				</span>
				<div className="gl-model-card__meta">
					{modelRowMeta(status, t, locale).map((line) => (
						<span key={line} className="gl-popup-section__row-meta">
							{line}
						</span>
					))}
				</div>

				{message !== null && (
					<span
						className={
							phase === 'error' ? 'gl-popup-section__row-error' : 'gl-popup-section__row-meta'
						}
					>
						{t(message)}
					</span>
				)}
			</button>

			{(status.status === 'installed' || status.status === 'loaded') &&
				onDeletePair !== undefined && (
					<IconButton
						label={t(phase === 'error' ? 'models.retryDelete' : 'models.deleteModel')}
						tone="danger"
						className="gl-model-card__delete"
						disabled={busy}
						onClick={handleDelete}
						icon={<Trash2 size={16} aria-hidden="true" />}
					/>
				)}

			{status.status === 'downloading' && onCancelPairDownload !== undefined && (
				<Button
					variant="secondary"
					className="gl-model-card__cancel"
					onClick={handleCancel}
					disabled={busy}
				>
					{phase === 'pending' ? t('models.cancelling') : t('common.cancel')}
				</Button>
			)}
		</div>
	);
}
