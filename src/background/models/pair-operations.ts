import type { MessageRouter } from '@/background/message-router';
import type { ModelCatalogApi } from '@/models/catalog';
import type { RouteResolution } from '@/models/route-planner';
import type { ModelCancelPairDownloadResult, ModelDeletePairResult } from '@/shared/messaging';

import type { ModelManager } from './model-manager';

export type PairModelOperations = {
	deletePairModels: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<ModelDeletePairResult>;
	cancelPairDownload: (
		sourceLanguage: string,
		targetLanguage: string,
	) => Promise<ModelCancelPairDownloadResult>;
};

export function createPairModelOperations(deps: {
	catalog: ModelCatalogApi;
	manager: ModelManager;
}): PairModelOperations {
	async function deletePairModels(
		sourceLanguage: string,
		targetLanguage: string,
	): Promise<ModelDeletePairResult> {
		const resolution = deps.catalog.resolveRouteCandidates(sourceLanguage, targetLanguage);

		if (resolution.status !== 'supported') {
			return { deletedModelIds: [], keptModelIds: [], failedModelIds: [] };
		}

		const sharedModelIds = collectModelIdsReferencedByOtherPairs(
			deps.catalog,
			sourceLanguage,
			targetLanguage,
		);

		const deletedModelIds: string[] = [];
		const keptModelIds: string[] = [];
		const failedModelIds: string[] = [];

		for (const modelId of collectDirectRouteModelIds(resolution)) {
			const check = await deps.manager.checkModel(modelId);

			if (check.status === 'not_installed') {
				continue;
			}

			if (sharedModelIds.has(modelId)) {
				keptModelIds.push(modelId);

				continue;
			}

			try {
				await deps.manager.deleteModel(modelId);
				deletedModelIds.push(modelId);
			} catch {
				failedModelIds.push(modelId);
			}
		}

		return { deletedModelIds, keptModelIds, failedModelIds };
	}

	async function cancelPairDownload(
		sourceLanguage: string,
		targetLanguage: string,
	): Promise<ModelCancelPairDownloadResult> {
		const resolution = deps.catalog.resolveRouteCandidates(sourceLanguage, targetLanguage);

		if (resolution.status !== 'supported') {
			return { cancelledModelIds: [] };
		}

		const cancelledModelIds: string[] = [];

		for (const modelId of collectDirectRouteModelIds(resolution)) {
			const check = await deps.manager.checkModel(modelId);

			if (check.status !== 'downloading' || check.operationId === undefined) {
				continue;
			}

			await deps.manager.cancelDownload(check.operationId);
			cancelledModelIds.push(modelId);
		}

		return { cancelledModelIds };
	}

	return { deletePairModels, cancelPairDownload };
}

// Deleting a pair must not remove a model file another pair still needs. Pivot
// routes reuse models that already exist as direct pairs, so scanning the direct
// routes of every executable pair covers every reference a route can have.
function collectModelIdsReferencedByOtherPairs(
	catalog: ModelCatalogApi,
	sourceLanguage: string,
	targetLanguage: string,
): Set<string> {
	const shared = new Set<string>();

	for (const pair of catalog.listExecutablePairs()) {
		if (pair.sourceLanguage === sourceLanguage && pair.targetLanguage === targetLanguage) {
			continue;
		}

		const resolution = catalog.resolveRouteCandidates(pair.sourceLanguage, pair.targetLanguage);

		if (resolution.status !== 'supported') {
			continue;
		}

		for (const modelId of collectDirectRouteModelIds(resolution)) {
			shared.add(modelId);
		}
	}

	return shared;
}

function collectDirectRouteModelIds(
	resolution: Extract<RouteResolution, { status: 'supported' }>,
): string[] {
	const modelIds: string[] = [];

	for (const candidate of resolution.candidates) {
		if (candidate.kind !== 'direct') {
			continue;
		}

		for (const modelId of candidate.route.modelIds) {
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
			operations.deletePairModels(payload.sourceLanguage, payload.targetLanguage),
		);
		router.registerHandler('model.cancelPairDownload', (payload) =>
			operations.cancelPairDownload(payload.sourceLanguage, payload.targetLanguage),
		);
	};
}
