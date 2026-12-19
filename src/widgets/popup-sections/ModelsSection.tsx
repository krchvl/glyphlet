import { useState } from 'react';
import { ArrowRight, Check, HardDrive, Info, Trash2 } from 'lucide-react';

import { Button, IconButton } from '@/shared/ui';
import { formatBytes, formatInstalledDate } from '@/shared/format';
import { getLanguageInfo, pairKey } from '@/shared/languages';
import type { CatalogPairStatus, ModelCancelPairDownloadResult } from '@/shared/messaging';
import type { ModelDeletePairResult } from '@/shared/messaging';

export interface ModelsSectionProps {
	pairStatuses: Record<string, CatalogPairStatus>;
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
}

type RowPhase = 'idle' | 'pending' | 'error';

const DELETION_ERROR_MESSAGE = "Couldn't remove all files.";
const CANCELLATION_ERROR_MESSAGE = "Couldn't cancel the download.";

export function ModelsSection({
	pairStatuses,
	onDeletePair,
	onCancelPairDownload,
	onRefreshPairStatuses,
	onSelect,
}: ModelsSectionProps) {
	const rows = Object.values(pairStatuses).filter(
		(status) =>
			status.status === 'installed' ||
			status.status === 'loaded' ||
			status.status === 'downloading',
	);

	return (
		<section className="gl-popup-section" aria-label="Models">
			<h2 className="gl-popup-section__title">Models</h2>

			{rows.length === 0 && (
				<p className="gl-popup-section__empty">
					No languages are downloaded yet. Translation models download automatically when you first
					translate a language.
				</p>
			)}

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
		</section>
	);
}

function modelRowMeta(status: CatalogPairStatus): string[] {
	if (status.status === 'downloading') {
		return ['Downloading…'];
	}

	const lines = [status.status === 'loaded' ? 'Loaded' : 'Installed'];

	if (status.viaLanguage !== undefined) {
		lines.push(`via ${getLanguageInfo(status.viaLanguage).name}`);
	}

	if (status.installedBytes !== undefined) {
		lines.push(formatBytes(status.installedBytes));
	}

	if (status.installedAt !== undefined) {
		lines.push(`Downloaded ${formatInstalledDate(status.installedAt)}`);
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
	const [phase, setPhase] = useState<RowPhase>('idle');
	const [message, setMessage] = useState<string | null>(null);

	const source = getLanguageInfo(status.sourceLanguage).name;
	const target = getLanguageInfo(status.targetLanguage).name;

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
				setMessage(DELETION_ERROR_MESSAGE);
				setPhase('error');

				return;
			}

			await onRefreshPairStatuses?.();

			setMessage(null);
			setPhase('idle');
		} catch {
			setMessage(DELETION_ERROR_MESSAGE);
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
			setMessage(CANCELLATION_ERROR_MESSAGE);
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
				<span className="gl-model-card__body">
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
							? 'Ready'
							: status.status === 'downloading'
								? 'Downloading'
								: 'Installed'}
					</span>
					<div className="gl-model-card__meta">
						{modelRowMeta(status)
							.filter((line) => !['Loaded', 'Installed', 'Downloading…'].includes(line))
							.map((line) => (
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
							{message}
						</span>
					)}
				</span>

				<span className="gl-model-card__info">
					<Info size={16} aria-hidden="true" />
				</span>
			</button>

			{(status.status === 'installed' || status.status === 'loaded') &&
				onDeletePair !== undefined && (
					<IconButton
						label={phase === 'error' ? 'Retry deleting model' : 'Delete model'}
						tone="danger"
						disabled={busy}
						onClick={handleDelete}
						icon={<Trash2 size={16} aria-hidden="true" />}
					/>
				)}

			{status.status === 'downloading' && onCancelPairDownload !== undefined && (
				<Button variant="secondary" onClick={handleCancel} disabled={busy}>
					{phase === 'pending' ? 'Cancelling…' : 'Cancel'}
				</Button>
			)}
		</div>
	);
}
