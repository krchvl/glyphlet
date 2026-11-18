import { describe, expect, it, vi } from 'vitest';

import type { ModelManager } from './model-manager';
import { createPairModelOperations } from './pair-operations';
import type { ModelCatalogApi } from '@/models/catalog';
import type { RouteCandidate } from '@/models/route-planner';

type ModelStatusStub = 'installed' | 'downloading' | 'not_installed';

function directCandidate(modelIds: string[]): RouteCandidate {
	return {
		kind: 'direct',
		route: { languages: modelIds, modelIds },
		models: [],
	} as unknown as RouteCandidate;
}

function createCatalogFixture(
	pairs: readonly { sourceLanguage: string; targetLanguage: string }[],
	routes: Readonly<Record<string, string[]>>,
): ModelCatalogApi {
	return {
		listExecutablePairs: () => pairs.map((pair) => ({ ...pair })),
		resolveRouteCandidates: (sourceLanguage: string, targetLanguage: string) => {
			const route = routes[`${sourceLanguage}>${targetLanguage}`];

			if (route === undefined) {
				return { status: 'unsupported' };
			}

			return { status: 'supported', candidates: [directCandidate(route)] };
		},
	} as unknown as ModelCatalogApi;
}

function createManagerFixture(
	modelStates: Readonly<Record<string, ModelStatusStub>>,
	options: { deleteErrorModelIds?: readonly string[] } = {},
): ModelManager {
	const manager = {
		checkModel: vi.fn(async (modelId: string) => {
			const status = modelStates[modelId] ?? 'not_installed';

			return {
				modelId,
				available: status === 'installed',
				status,
				...(status === 'downloading' ? { operationId: `op-${modelId}` } : {}),
			};
		}),
		deleteModel: vi.fn(async (modelId: string) => {
			if (options.deleteErrorModelIds?.includes(modelId)) {
				throw new Error('delete failed');
			}

			return { modelId, deleted: true };
		}),
		cancelDownload: vi.fn(async () => ({ cancelled: true })),
	};

	return manager as unknown as ModelManager;
}

describe('pair model operations', () => {
	it('deletes every model of an unshared pair', async () => {
		const catalog = createCatalogFixture([{ sourceLanguage: 'en', targetLanguage: 'ru' }], {
			'en>ru': ['m-en-ru-a', 'm-en-ru-b'],
		});
		const manager = createManagerFixture({
			'm-en-ru-a': 'installed',
			'm-en-ru-b': 'installed',
		});
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.deletePairModels('en', 'ru')).resolves.toEqual({
			deletedModelIds: ['m-en-ru-a', 'm-en-ru-b'],
			keptModelIds: [],
			failedModelIds: [],
		});

		expect(manager.deleteModel).toHaveBeenCalledTimes(2);
	});

	it('keeps models that another installed pair references', async () => {
		const catalog = createCatalogFixture(
			[
				{ sourceLanguage: 'en', targetLanguage: 'ru' },
				{ sourceLanguage: 'en', targetLanguage: 'es' },
			],
			{
				'en>ru': ['m-shared', 'm-en-ru'],
				'en>es': ['m-shared', 'm-en-es'],
			},
		);
		const manager = createManagerFixture({
			'm-shared': 'installed',
			'm-en-ru': 'installed',
		});
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.deletePairModels('en', 'ru')).resolves.toEqual({
			deletedModelIds: ['m-en-ru'],
			keptModelIds: ['m-shared'],
			failedModelIds: [],
		});

		expect(manager.deleteModel).not.toHaveBeenCalledWith('m-shared');
	});

	it('treats a downloading model referenced by another pair as shared', async () => {
		const catalog = createCatalogFixture(
			[
				{ sourceLanguage: 'en', targetLanguage: 'ru' },
				{ sourceLanguage: 'en', targetLanguage: 'es' },
			],
			{
				'en>ru': ['m-shared'],
				'en>es': ['m-shared'],
			},
		);
		const manager = createManagerFixture({ 'm-shared': 'downloading' });
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.deletePairModels('en', 'ru')).resolves.toEqual({
			deletedModelIds: [],
			keptModelIds: ['m-shared'],
			failedModelIds: [],
		});
	});

	it('continues past a failed deletion and reports it', async () => {
		const catalog = createCatalogFixture([{ sourceLanguage: 'en', targetLanguage: 'ru' }], {
			'en>ru': ['m-a', 'm-b'],
		});
		const manager = createManagerFixture(
			{ 'm-a': 'installed', 'm-b': 'installed' },
			{ deleteErrorModelIds: ['m-a'] },
		);
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.deletePairModels('en', 'ru')).resolves.toEqual({
			deletedModelIds: ['m-b'],
			keptModelIds: [],
			failedModelIds: ['m-a'],
		});
	});

	it('skips models that are not on disk and returns empty for unsupported pairs', async () => {
		const catalog = createCatalogFixture([{ sourceLanguage: 'en', targetLanguage: 'ru' }], {
			'en>ru': ['m-missing'],
		});
		const manager = createManagerFixture({ 'm-missing': 'not_installed' });
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.deletePairModels('en', 'ru')).resolves.toEqual({
			deletedModelIds: [],
			keptModelIds: [],
			failedModelIds: [],
		});
		await expect(operations.deletePairModels('de', 'fr')).resolves.toEqual({
			deletedModelIds: [],
			keptModelIds: [],
			failedModelIds: [],
		});
		expect(manager.deleteModel).not.toHaveBeenCalled();
	});

	it('cancels downloads of the pair through their operations', async () => {
		const catalog = createCatalogFixture([{ sourceLanguage: 'en', targetLanguage: 'ru' }], {
			'en>ru': ['m-downloading', 'm-installed'],
		});
		const manager = createManagerFixture({
			'm-downloading': 'downloading',
			'm-installed': 'installed',
		});
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.cancelPairDownload('en', 'ru')).resolves.toEqual({
			cancelledModelIds: ['m-downloading'],
		});

		expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
		expect(manager.cancelDownload).toHaveBeenCalledWith('op-m-downloading');
	});
});
