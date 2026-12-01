import { useState } from 'react';

import { Button } from '@/shared/ui';
import { formatBytes, formatInstalledDate } from '@/shared/format';
import { getLanguageInfo, pairKey } from '@/shared/languages';
import type {
	CatalogPairStatus,
	ModelAffectedPair,
	ModelCancelPairDownloadResult,
} from '@/shared/messaging';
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
}

type RowPhase = 'idle' | 'confirm' | 'shared-confirm' | 'pending' | 'error';

const DELETION_ERROR_MESSAGE = "Couldn't remove all files.";
const SHARED_FILES_MESSAGE = 'Files are shared with other language pairs.';
const SHARED_FILES_CONFIRM_MESSAGE =
	'Delete the shared files anyway? These pairs will need them again:';
const CANCELLATION_ERROR_MESSAGE = "Couldn't cancel the download.";

export function ModelsSection({
	pairStatuses,
	onDeletePair,
	onCancelPairDownload,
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
				/>
			))}
		</section>
	);
}

function deleteButtonLabel(phase: RowPhase): string {
	if (phase === 'confirm') {
		return 'Confirm delete';
	}

	if (phase === 'shared-confirm') {
		return 'Delete shared files';
	}

	if (phase === 'pending') {
		return 'Deleting…';
	}

	if (phase === 'error') {
		return 'Retry';
	}

	return 'Delete';
}

function describeAffectedPairs(pairs: ModelAffectedPair[]): string {
	return pairs
		.map((pair) => {
			const source = getLanguageInfo(pair.sourceLanguage).name;
			const target = getLanguageInfo(pair.targetLanguage).name;

			return `${source} → ${target}`;
		})
		.join('; ');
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
}: {
	status: CatalogPairStatus;
	onDeletePair: ModelsSectionProps['onDeletePair'];
	onCancelPairDownload: ModelsSectionProps['onCancelPairDownload'];
}) {
	const [phase, setPhase] = useState<RowPhase>('idle');
	const [message, setMessage] = useState<string | null>(null);
	const [forceNext, setForceNext] = useState(false);

	const source = getLanguageInfo(status.sourceLanguage).name;
	const target = getLanguageInfo(status.targetLanguage).name;

	async function handleDelete() {
		if (onDeletePair === undefined) {
			return;
		}

		if (phase === 'idle') {
			setPhase('confirm');
			setMessage(null);
			setForceNext(false);

			return;
		}

		if (phase !== 'confirm' && phase !== 'shared-confirm' && phase !== 'error') {
			return;
		}

		const force = forceNext || phase === 'shared-confirm';
		setForceNext(force);
		setPhase('pending');
		setMessage(null);

		try {
			const result = await onDeletePair(status.sourceLanguage, status.targetLanguage, force);

			if (result.failedModelIds.length > 0) {
				setMessage(DELETION_ERROR_MESSAGE);
				setPhase('error');

				return;
			}

			if (result.keptModelIds.length > 0) {
				const affected = describeAffectedPairs(result.affectedPairs);
				setMessage(
					affected.length > 0
						? `${SHARED_FILES_CONFIRM_MESSAGE} ${affected}`
						: SHARED_FILES_MESSAGE,
				);
				setPhase('shared-confirm');

				return;
			}

			setMessage(null);
			setForceNext(false);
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

	return (
		<div className="gl-popup-section__row">
			<span className="gl-popup-section__row-text">
				<span className="gl-popup-section__row-title">
					{source} → {target}
				</span>

				{modelRowMeta(status).map((line) => (
					<span key={line} className="gl-popup-section__row-meta">
						{line}
					</span>
				))}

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

			{(status.status === 'installed' || status.status === 'loaded') &&
				onDeletePair !== undefined && (
					<Button variant="secondary" onClick={handleDelete} disabled={busy}>
						{deleteButtonLabel(phase)}
					</Button>
				)}

			{status.status === 'downloading' && onCancelPairDownload !== undefined && (
				<Button variant="secondary" onClick={handleCancel} disabled={busy}>
					{phase === 'pending' ? 'Cancelling…' : 'Cancel'}
				</Button>
			)}
		</div>
	);
}
