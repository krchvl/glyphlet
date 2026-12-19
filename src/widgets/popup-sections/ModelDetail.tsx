import { ArrowRight, Check, HardDrive, Download } from 'lucide-react';
import { useEffect, useState } from 'react';

import { formatBytes, formatInstalledDate } from '@/shared/format';
import { getLanguageInfo } from '@/shared/languages';
import type { CatalogModelInfoResult, ModelCheckResult } from '@/shared/messaging';

const MOZILLA_MODELS_URL = 'https://mozilla.github.io/translations/firefox-models/';

export interface ModelDetailProps {
	sourceLanguage: string;
	targetLanguage: string;
	modelIds: string[];
	routeKind: 'direct' | 'pivot';
	viaLanguage?: string;
	getModelInfo: (modelId: string) => Promise<CatalogModelInfoResult>;
	checkModel: (modelId: string) => Promise<ModelCheckResult>;
}

type ModelMeta = {
	info: CatalogModelInfoResult;
	status: ModelCheckResult;
};

export function ModelDetail({
	sourceLanguage,
	targetLanguage,
	modelIds,
	routeKind,
	viaLanguage,
	getModelInfo,
	checkModel,
}: ModelDetailProps) {
	const [models, setModels] = useState<ModelMeta[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const modelIdsKey = modelIds.join('|');

	useEffect(() => {
		let alive = true;

		const ids = modelIdsKey.length === 0 ? [] : modelIdsKey.split('|');

		async function load() {
			try {
				const results = await Promise.all(
					ids.map(async (modelId) => {
						const [info, status] = await Promise.all([getModelInfo(modelId), checkModel(modelId)]);

						return { info, status };
					}),
				);

				if (alive) {
					setModels(results);
					setLoaded(true);
				}
			} catch {
				if (alive) {
					setLoadError('Couldn’t load model details. Try again.');
					setLoaded(true);
				}
			}
		}

		void load();

		return () => {
			alive = false;
		};
	}, [modelIdsKey, getModelInfo, checkModel]);

	const sourceName = getLanguageInfo(sourceLanguage).name;
	const targetName = getLanguageInfo(targetLanguage).name;

	if (!loaded) {
		return <p className="gl-popup-section__empty">Loading model details…</p>;
	}

	if (loadError !== null) {
		return (
			<section className="gl-popup-section" aria-label="Model detail">
				<p className="gl-popup-section__row-error">{loadError}</p>
			</section>
		);
	}

	return (
		<section
			className="gl-popup-section gl-model-detail"
			aria-label={`${sourceName} → ${targetName} models`}
		>
			<div className="gl-model-detail__heading">
				<h2 className="gl-popup-section__title gl-model-detail__direction">
					{sourceName}
					<ArrowRight size={16} aria-hidden="true" />
					{targetName}
				</h2>
				{routeKind === 'pivot' && viaLanguage !== undefined && (
					<p className="gl-popup-section__text">
						Pivot route via {getLanguageInfo(viaLanguage).name}
					</p>
				)}
			</div>

			{models.map((model) => (
				<ModelCard key={model.info.id} model={model} />
			))}
		</section>
	);
}

function modelStatusLabel(status: ModelCheckResult['status']): string {
	switch (status) {
		case 'installed':
			return 'Installed';
		case 'downloading':
			return 'Downloading';
		case 'corrupted':
			return 'Corrupted';
		default:
			return 'Not installed';
	}
}

function ModelCard({ model }: { model: ModelMeta }) {
	const { info, status } = model;
	const totalBytes = info.files.reduce((sum, file) => sum + file.sizeBytes, 0);
	const totalCompressed = info.files.reduce(
		(sum, file) => sum + file.sources.reduce((s, source) => Math.max(s, source.sizeBytes), 0),
		0,
	);

	return (
		<article className="gl-model-detail__card">
			<div className="gl-model-detail__card-header">
				<strong className="gl-model-detail__card-title">{info.name}</strong>
				<span className="gl-model-card__status">
					{status.status === 'installed' ? (
						<Check size={12} aria-hidden="true" />
					) : status.status === 'downloading' ? (
						<Download size={12} aria-hidden="true" />
					) : (
						<HardDrive size={12} aria-hidden="true" />
					)}
					{modelStatusLabel(status.status)}
				</span>
			</div>

			<div className="gl-model-detail__meta-grid">
				<div className="gl-model-detail__meta-item">
					<span className="gl-model-detail__meta-label">Model ID</span>
					<span className="gl-model-detail__meta-value">{info.id}</span>
				</div>
				<div className="gl-model-detail__meta-item">
					<span className="gl-model-detail__meta-label">Revision</span>
					<span className="gl-model-detail__meta-value gl-model-detail__mono">{info.revision}</span>
				</div>
				<div className="gl-model-detail__meta-item">
					<span className="gl-model-detail__meta-label">Architecture</span>
					<span className="gl-model-detail__meta-value">{info.architecture}</span>
				</div>
				<div className="gl-model-detail__meta-item">
					<span className="gl-model-detail__meta-label">Version</span>
					<span className="gl-model-detail__meta-value">{info.upstreamVersion}</span>
				</div>
				<div className="gl-model-detail__meta-item">
					<span className="gl-model-detail__meta-label">Format</span>
					<span className="gl-model-detail__meta-value">
						{info.runtimeCompatibility.modelFormatVersion} ·{' '}
						{info.runtimeCompatibility.gemmPrecision}
					</span>
				</div>
				{status.installedAt !== undefined && (
					<div className="gl-model-detail__meta-item">
						<span className="gl-model-detail__meta-label">Downloaded</span>
						<span className="gl-model-detail__meta-value">
							{formatInstalledDate(status.installedAt)}
						</span>
					</div>
				)}
				{status.installedBytes !== undefined && (
					<div className="gl-model-detail__meta-item">
						<span className="gl-model-detail__meta-label">Installed size</span>
						<span className="gl-model-detail__meta-value">
							{formatBytes(status.installedBytes)}
						</span>
					</div>
				)}
				<div className="gl-model-detail__meta-item">
					<span className="gl-model-detail__meta-label">Decompressed size</span>
					<span className="gl-model-detail__meta-value">{formatBytes(totalBytes)}</span>
				</div>
				<div className="gl-model-detail__meta-item">
					<span className="gl-model-detail__meta-label">Download size</span>
					<span className="gl-model-detail__meta-value">{formatBytes(totalCompressed)}</span>
				</div>
			</div>

			<div className="gl-model-detail__section-label">Files</div>
			<div className="gl-model-detail__files">
				{info.files.map((file) => (
					<div key={file.id} className="gl-model-detail__file">
						<div className="gl-model-detail__file-header">
							<span className="gl-model-detail__file-role">{file.role}</span>
							<span className="gl-model-detail__file-size">{formatBytes(file.sizeBytes)}</span>
						</div>
						<div className="gl-model-detail__file-meta gl-model-detail__mono">{file.id}</div>
						<div className="gl-model-detail__file-meta">
							<span className="gl-model-detail__mono">{file.sha256}</span>
						</div>
						{file.provenance.lastModified > 0 && (
							<div className="gl-model-detail__file-meta gl-model-detail__file-updated">
								Source updated {formatInstalledDate(file.provenance.lastModified)}
							</div>
						)}
						{file.sources.length > 0 && (
							<div className="gl-model-detail__sources">
								{file.sources.map((source) => (
									<div key={`${source.provider}:${source.url}`} className="gl-model-detail__source">
										{source.provider === 'mozilla' ? (
											<a
												className="gl-model-detail__source-provider gl-model-detail__source-link"
												href={MOZILLA_MODELS_URL}
												target="_blank"
												rel="noopener noreferrer"
											>
												{source.provider}
											</a>
										) : (
											<span className="gl-model-detail__source-provider">{source.provider}</span>
										)}
										<span className="gl-model-detail__source-meta">
											{formatBytes(source.sizeBytes)} · {source.encoding}
										</span>
									</div>
								))}
							</div>
						)}
					</div>
				))}
			</div>

			<div className="gl-model-detail__section-label">License</div>
			<div className="gl-model-detail__license">
				<a
					className="gl-model-detail__license-link"
					href={info.license.url}
					target="_blank"
					rel="noopener noreferrer"
				>
					{info.license.spdxId}
				</a>
			</div>
		</article>
	);
}
