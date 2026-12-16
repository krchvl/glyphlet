import { createSuccessResult } from '@/shared/messaging/protocol';
import type { Result } from '@/shared/messaging/protocol';

import { validateModelCatalog } from './catalog-schema';
import { resolveCatalogLanguage } from './language';
import { resolveRouteCandidates, selectInstalledRoute } from './route-planner';
import type { RouteCandidate, RouteResolution, IsModelInstalled } from './route-planner';
import { DOWNLOAD_SOURCE_PROVIDERS, MODEL_CATALOG_SCHEMA_VERSION } from './types';
import type { ModelCatalogEntry, DownloadSource } from './types';

// Mirrors ENGINE_COMPATIBILITY.verifiedModelFormatVersions in
// scripts/model-catalog/builder.mjs: publication versions executed against the pinned
// v0.6.0 runtime by profile fixtures in the engine-worker integration suite.
export const DEFAULT_SUPPORTED_MODEL_FORMAT_VERSIONS: readonly string[] = ['3.0', '3.1'];

export type LanguagePair = {
	sourceLanguage: string;
	targetLanguage: string;
};

export type ModelCatalogApi = {
	catalogVersion: string;
	catalogPolicyVersion: string;
	listModels(): readonly ModelCatalogEntry[];
	findModel(modelId: string): ModelCatalogEntry | undefined;
	listCatalogPairs(): readonly LanguagePair[];
	listSupportedPairs(): readonly LanguagePair[];
	listExecutablePairs(): readonly LanguagePair[];
	resolveRouteCandidates(sourceTag: string, targetTag: string): RouteResolution;
	selectInstalledRoute(
		candidates: readonly RouteCandidate[],
		isModelInstalled: IsModelInstalled,
	): RouteCandidate | undefined;
	resolveFileSources(modelId: string, fileId: string): readonly DownloadSource[] | undefined;
	normalizeLanguage(tag: string): string | undefined;
};

export type CreateModelCatalogOptions = {
	supportedModelFormatVersions?: readonly string[];
};

// Returned data is deeply frozen so nothing can mutate the catalog the resolver sees
// after its digest has been verified.
export function createModelCatalog(
	value: unknown,
	options: CreateModelCatalogOptions = {},
): Result<ModelCatalogApi> {
	const validation = validateModelCatalog(value);
	if (!validation.success) {
		return validation;
	}

	const catalog = deepFreeze(validation.data);
	const supportedModelFormatVersions =
		options.supportedModelFormatVersions ?? DEFAULT_SUPPORTED_MODEL_FORMAT_VERSIONS;

	const catalogLanguages = [
		...new Set(catalog.models.flatMap((model) => [model.sourceLanguage, model.targetLanguage])),
	];

	const catalogPairs = deepFreeze(
		catalog.models.map((model) => ({
			sourceLanguage: model.sourceLanguage,
			targetLanguage: model.targetLanguage,
		})),
	);

	const findModel = (modelId: string): ModelCatalogEntry | undefined =>
		catalog.models.find((model) => model.id === modelId);

	// Route resolution walks the whole catalog, and the page path asks for the same pair once per
	// segment. The catalog is frozen and does not change while it is loaded, so one answer per
	// pair is enough and is kept for the lifetime of the catalog.
	const routeResolutions = new Map<string, RouteResolution>();

	function resolveCached(sourceTag: string, targetTag: string): RouteResolution {
		const key = JSON.stringify([sourceTag, targetTag]);
		const cached = routeResolutions.get(key);

		if (cached !== undefined) {
			return cached;
		}

		// The answer is shared by every caller, so it is frozen like the catalog itself.
		const resolution = Object.freeze(
			resolveRouteCandidates(catalog.models, sourceTag, targetTag, {
				supportedModelFormatVersions,
			}),
		);

		routeResolutions.set(key, resolution);

		return resolution;
	}

	const listSupportedPairs = (): readonly LanguagePair[] => {
		const pairs: LanguagePair[] = [];

		for (const sourceLanguage of catalogLanguages) {
			for (const targetLanguage of catalogLanguages) {
				if (sourceLanguage === targetLanguage) {
					continue;
				}

				const resolution = resolveCached(sourceLanguage, targetLanguage);

				if (resolution.status === 'supported') {
					pairs.push({ sourceLanguage, targetLanguage });
				}
			}
		}

		return deepFreeze(pairs);
	};

	return createSuccessResult({
		catalogVersion: catalog.catalogVersion,
		catalogPolicyVersion: catalog.catalogPolicyVersion,
		listModels: () => catalog.models,
		findModel,
		listCatalogPairs: () => catalogPairs,
		listSupportedPairs,
		listExecutablePairs: listSupportedPairs,
		resolveRouteCandidates: (sourceTag, targetTag) => resolveCached(sourceTag, targetTag),
		selectInstalledRoute,
		resolveFileSources: (modelId, fileId) => {
			const model = findModel(modelId);
			const file = model?.files.find((entry) => entry.id === fileId);

			return file?.sources;
		},
		normalizeLanguage: (tag) => resolveCatalogLanguage(tag, catalogLanguages),
	});
}

function deepFreeze<T>(value: T): T {
	if (Array.isArray(value)) {
		for (const item of value) {
			deepFreeze(item);
		}

		return Object.freeze(value);
	}

	if (typeof value === 'object' && value !== null) {
		for (const item of Object.values(value as Record<string, unknown>)) {
			deepFreeze(item);
		}

		return Object.freeze(value);
	}

	return value;
}

export { MODEL_CATALOG_SCHEMA_VERSION, DOWNLOAD_SOURCE_PROVIDERS };
export type { ModelCatalog, ModelCatalogEntry, ModelFileEntry, DownloadSource } from './types';
export type { RouteCandidate, RouteResolution, InstalledModelRef } from './route-planner';
