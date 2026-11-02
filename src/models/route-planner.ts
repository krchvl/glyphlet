import type { TranslationRoute } from '@/shared/messaging/messages';

import { normalizeLanguageTag, resolveCatalogLanguage } from './language';
import type { ModelCatalogEntry } from './types';

export type RouteCandidate = {
	kind: 'direct' | 'pivot';
	route: TranslationRoute;
	models: readonly ModelCatalogEntry[];
};

export type RouteResolution =
	| {
			// Catalog-level existence + compatibility; a pivot candidate is not executable
			// by the worker yet.
			// TODO: Hand pivot routes to the worker once it accepts multiple modelIds (issues #45–46).
			status: 'supported';
			candidates: readonly RouteCandidate[];
	  }
	| { status: 'identity' }
	| { status: 'unsupported' };

export type InstalledModelRef = {
	modelId: string;
	revision: string;
};

export type IsModelInstalled = (ref: InstalledModelRef) => boolean;

export type RoutePlannerOptions = {
	supportedModelFormatVersions: readonly string[];
};

// Catalog-level only: installation state is deliberately layered on top by
// selectInstalledRoute instead of being consulted here.
export function resolveRouteCandidates(
	models: readonly ModelCatalogEntry[],
	sourceTag: string,
	targetTag: string,
	options: RoutePlannerOptions,
): RouteResolution {
	// Identity is decided on the normalized tags alone, without catalog matching: asking
	// for the same language is a no-op even when the catalog does not know it.
	const normalizedSource = normalizeLanguageTag(sourceTag);
	const normalizedTarget = normalizeLanguageTag(targetTag);

	if (normalizedSource !== undefined && normalizedSource === normalizedTarget) {
		return { status: 'identity' };
	}

	const catalogLanguages = [
		...new Set(models.flatMap((model) => [model.sourceLanguage, model.targetLanguage])),
	];
	const source = resolveCatalogLanguage(sourceTag, catalogLanguages);
	const target = resolveCatalogLanguage(targetTag, catalogLanguages);

	if (source === undefined || target === undefined) {
		return { status: 'unsupported' };
	}

	if (source === target) {
		return { status: 'identity' };
	}

	const routeable = models.filter((model) =>
		options.supportedModelFormatVersions.includes(model.runtimeCompatibility.modelFormatVersion),
	);

	const candidates: RouteCandidate[] = [];

	const direct = routeable.find(
		(model) => model.sourceLanguage === source && model.targetLanguage === target,
	);
	if (direct !== undefined) {
		candidates.push({
			kind: 'direct',
			route: { languages: [source, target], modelIds: [direct.id] },
			models: [direct],
		});
	}

	for (const intermediate of collectPivotLanguages(routeable, source, target)) {
		const firstLeg = routeable.find(
			(model) => model.sourceLanguage === source && model.targetLanguage === intermediate,
		);
		const secondLeg = routeable.find(
			(model) => model.sourceLanguage === intermediate && model.targetLanguage === target,
		);

		if (firstLeg === undefined || secondLeg === undefined) {
			continue;
		}

		candidates.push({
			kind: 'pivot',
			route: { languages: [source, intermediate, target], modelIds: [firstLeg.id, secondLeg.id] },
			models: [firstLeg, secondLeg],
		});
	}

	if (candidates.length === 0) {
		return { status: 'unsupported' };
	}

	return deepFreeze({ status: 'supported', candidates });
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

// Pivot languages are ordered lexicographically so that resolution is deterministic when
// several intermediates could serve the same pair.
function collectPivotLanguages(
	models: readonly ModelCatalogEntry[],
	source: string,
	target: string,
): string[] {
	const outgoing = new Set(
		models.filter((model) => model.sourceLanguage === source).map((model) => model.targetLanguage),
	);
	const incoming = new Set(
		models.filter((model) => model.targetLanguage === target).map((model) => model.sourceLanguage),
	);

	const intermediates = [...outgoing].filter(
		(language) => incoming.has(language) && language !== source && language !== target,
	);

	return intermediates.sort();
}

// Returning undefined means the direction is supported but requires a download —
// it is not an unsupported pair.
export function selectInstalledRoute(
	candidates: readonly RouteCandidate[],
	isModelInstalled: IsModelInstalled,
): RouteCandidate | undefined {
	return candidates.find((candidate) =>
		candidate.models.every((model) =>
			isModelInstalled({ modelId: model.id, revision: model.revision }),
		),
	);
}
