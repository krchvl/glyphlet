import type { MessageRouter } from '@/background/message-router';
import type { ModelCatalogApi } from '@/models/catalog';
import { candidateModelIds } from '@/models/route-candidate';
import type { RouteResolution } from '@/models/route-planner';
import type {
	ModelAffectedPair,
	ModelCancelPairDownloadResult,
	ModelDeletePairResult,
} from '@/shared/messaging';

import type { ModelManager } from './model-manager';

export type PairModelOperations = {
	deletePairModels: (
		sourceLanguage: string,
		targetLanguage: string,
		force?: boolean,
	) => Promise<ModelDeletePairResult>;
	cancelPairDownload: (
		sourceLanguage: string,
		targetLanguage: string,
		consumerId?: string,
	) => Promise<ModelCancelPairDownloadResult>;
};

export function createPairModelOperations(deps: {
	catalog: ModelCatalogApi;
	manager: ModelManager;
}): PairModelOperations {
	async function deletePairModels(
		sourceLanguage: string,
		targetLanguage: string,
		force = false,
	): Promise<ModelDeletePairResult> {
		const resolution = deps.catalog.resolveRouteCandidates(sourceLanguage, targetLanguage);

		if (resolution.status !== 'supported') {
			return { deletedModelIds: [], keptModelIds: [], failedModelIds: [], affectedPairs: [] };
		}

		const sharedUsage = collectSharedModelUsage(deps.catalog, sourceLanguage, targetLanguage);

		const deletedModelIds: string[] = [];
		const keptModelIds: string[] = [];
		const failedModelIds: string[] = [];
		const affectedPairs = new Map<string, ModelAffectedPair>();

		for (const modelId of collectRouteModelIds(resolution)) {
			const check = await deps.manager.checkModel(modelId);

			if (check.status === 'not_installed') {
				continue;
			}

			const pairs = sharedUsage.get(modelId);
			if (pairs && !force) {
				keptModelIds.push(modelId);
				addAffectedPairs(affectedPairs, pairs);

				continue;
			}

			try {
				await deps.manager.deleteModel(modelId);
				deletedModelIds.push(modelId);

				if (pairs) {
					addAffectedPairs(affectedPairs, pairs);
				}
			} catch {
				failedModelIds.push(modelId);
			}
		}

		return {
			deletedModelIds,
			keptModelIds,
			failedModelIds,
			affectedPairs: [...affectedPairs.values()],
		};
	}

	async function cancelPairDownload(
		sourceLanguage: string,
		targetLanguage: string,
		consumerId?: string,
	): Promise<ModelCancelPairDownloadResult> {
		const resolution = deps.catalog.resolveRouteCandidates(sourceLanguage, targetLanguage);

		if (resolution.status !== 'supported') {
			return { cancelledModelIds: [] };
		}

		const cancelledModelIds: string[] = [];

		for (const modelId of collectRouteModelIds(resolution)) {
			const check = await deps.manager.checkModel(modelId);

			if (check.status !== 'downloading' || check.operationId === undefined) {
				continue;
			}

			const cancelled = await deps.manager.cancelDownload(check.operationId, consumerId);

			if (cancelled.cancelled) {
				cancelledModelIds.push(modelId);
			}
		}

		return { cancelledModelIds };
	}

	return { deletePairModels, cancelPairDownload };
}

function collectSharedModelUsage(
	catalog: ModelCatalogApi,
	sourceLanguage: string,
	targetLanguage: string,
): Map<string, ModelAffectedPair[]> {
	const usage = new Map<string, ModelAffectedPair[]>();

	for (const pair of catalog.listExecutablePairs()) {
		if (pair.sourceLanguage === sourceLanguage && pair.targetLanguage === targetLanguage) {
			continue;
		}

		const resolution = catalog.resolveRouteCandidates(pair.sourceLanguage, pair.targetLanguage);

		if (resolution.status !== 'supported') {
			continue;
		}

		for (const modelId of collectRouteModelIds(resolution)) {
			const pairs = usage.get(modelId) ?? [];
			const existing = pairs.find(
				(candidate) =>
					candidate.sourceLanguage === pair.sourceLanguage &&
					candidate.targetLanguage === pair.targetLanguage,
			);

			if (existing) {
				if (!existing.modelIds.includes(modelId)) {
					existing.modelIds.push(modelId);
				}
			} else {
				pairs.push({
					sourceLanguage: pair.sourceLanguage,
					targetLanguage: pair.targetLanguage,
					modelIds: [modelId],
				});
			}

			usage.set(modelId, pairs);
		}
	}

	return usage;
}

function addAffectedPairs(
	target: Map<string, ModelAffectedPair>,
	pairs: ModelAffectedPair[],
): void {
	for (const pair of pairs) {
		const key = `${pair.sourceLanguage}\u0000${pair.targetLanguage}`;
		const existing = target.get(key);

		if (existing) {
			for (const modelId of pair.modelIds) {
				if (!existing.modelIds.includes(modelId)) {
					existing.modelIds.push(modelId);
				}
			}
		} else {
			target.set(key, {
				sourceLanguage: pair.sourceLanguage,
				targetLanguage: pair.targetLanguage,
				modelIds: [...pair.modelIds],
			});
		}
	}
}

function collectRouteModelIds(
	resolution: Extract<RouteResolution, { status: 'supported' }>,
): string[] {
	const modelIds: string[] = [];

	for (const candidate of resolution.candidates) {
		for (const modelId of candidateModelIds(candidate)) {
			if (!modelIds.includes(modelId)) {
				modelIds.push(modelId);
			}
		}
	}

	return modelIds;
}

export function createPairModelHandlerRegistration(
	operations: PairModelOperations,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('model.deletePair', (payload) =>
			operations.deletePairModels(payload.sourceLanguage, payload.targetLanguage, payload.force),
		);
		router.registerHandler('model.cancelPairDownload', (payload) =>
			operations.cancelPairDownload(
				payload.sourceLanguage,
				payload.targetLanguage,
				payload.consumerId,
			),
		);
	};
}
