import type { ModelFileRole } from '@/shared/engine-contracts';

export const MODEL_CATALOG_SCHEMA_VERSION = 1;

export const DOWNLOAD_SOURCE_PROVIDERS = ['mozilla', 'glyphlet-mirror'] as const;

export type DownloadSourceProvider = (typeof DOWNLOAD_SOURCE_PROVIDERS)[number];

export const DOWNLOAD_SOURCE_ENCODINGS = ['zstd', 'gzip', 'identity'] as const;

export type DownloadSourceEncoding = (typeof DOWNLOAD_SOURCE_ENCODINGS)[number];

export type DownloadSource = {
	provider: DownloadSourceProvider;
	url: string;
	sizeBytes: number;
	sha256: string;
	encoding: DownloadSourceEncoding;
};

export type ModelFileProvenance = {
	recordId: string;
	lastModified: number;
};

export type ModelFileEntry = {
	id: string;
	role: ModelFileRole;
	sizeBytes: number;
	sha256: string;
	sources: readonly DownloadSource[];
	provenance: ModelFileProvenance;
};

export const GEMM_PRECISIONS = ['int8shiftAlphaAll', 'int8shiftAll'] as const;

export type GemmPrecision = (typeof GEMM_PRECISIONS)[number];

export type ModelRuntimeCompatibility = {
	modelFormatVersion: string;
	gemmPrecision: GemmPrecision;
};

export type ModelLicense = {
	spdxId: 'MPL-2.0';
	url: string;
};

export type ModelCatalogEntry = {
	id: string;
	revision: string;
	name: string;
	sourceLanguage: string;
	targetLanguage: string;
	architecture: string;
	upstreamVersion: string;
	runtimeCompatibility: ModelRuntimeCompatibility;
	files: readonly ModelFileEntry[];
	license: ModelLicense;
};

export type ModelCatalogProvenance = {
	bucket: string;
	collection: string;
	attachmentBaseUrl: string;
};

export type ModelCatalog = {
	schemaVersion: 1;
	catalogPolicyVersion: string;
	catalogVersion: string;
	catalogDigest: string;
	provenance: ModelCatalogProvenance;
	models: readonly ModelCatalogEntry[];
};

// The manifest hashed into `revision`: exactly the metadata that changes how the runtime
// interprets the model. Upstream publication metadata, URLs, and encoding are excluded
// because they change neither the installed bytes nor their interpretation.
export type ModelRevisionManifest = {
	id: string;
	sourceLanguage: string;
	targetLanguage: string;
	architecture: string;
	modelFormatVersion: string;
	gemmPrecision: GemmPrecision;
	files: readonly { role: ModelFileRole; sha256: string }[];
};

export function buildRevisionManifest(entry: {
	id: string;
	sourceLanguage: string;
	targetLanguage: string;
	architecture: string;
	modelFormatVersion: string;
	gemmPrecision: GemmPrecision;
	files: readonly { role: ModelFileRole; sha256: string }[];
}): ModelRevisionManifest {
	// Hashed input must not depend on the locale environment, so the fixed role set is
	// ordered by Unicode code units.
	const files = [...entry.files].sort((left, right) =>
		left.role < right.role ? -1 : left.role > right.role ? 1 : 0,
	);

	return {
		id: entry.id,
		sourceLanguage: entry.sourceLanguage,
		targetLanguage: entry.targetLanguage,
		architecture: entry.architecture,
		modelFormatVersion: entry.modelFormatVersion,
		gemmPrecision: entry.gemmPrecision,
		files,
	};
}
