import { describe, expect, it, vi } from 'vitest';

import type { ModelManager } from './model-manager';
import { createPairModelOperations } from './pair-operations';
import type { ModelCatalogApi } from '@/models/catalog';
import { createRouteCandidate } from '@/models/route-candidate';
import type { RouteCandidate } from '@/models/route-planner';

type ModelStatusStub = 'installed' | 'downloading' | 'not_installed';

function modelEntry(id: string, sourceLanguage: string, targetLanguage: string) {
	return {
		id,
		sourceLanguage,
		targetLanguage,
	} as unknown as RouteCandidate['legs'][number]['model'];
}

function directCandidate(modelId: string): RouteCandidate {
	return createRouteCandidate('direct', [
		{
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			model: modelEntry(modelId, 'en', 'ru'),
		},
	]);
}

function pivotCandidate(modelIds: string[]): RouteCandidate {
	const [firstId = 'de-en', secondId = 'en-es'] = modelIds;

	return createRouteCandidate('pivot', [
		{
			sourceLanguage: 'de',
			targetLanguage: 'en',
			model: modelEntry(firstId, 'de', 'en'),
		},
		{
			sourceLanguage: 'en',
			targetLanguage: 'es',
			model: modelEntry(secondId, 'en', 'es'),
		},
	]);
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

			const candidate = route.length > 1 ? pivotCandidate(route) : directCandidate(route[0]!);

			return { status: 'supported', candidates: [candidate] };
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
			affectedPairs: [],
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
			affectedPairs: [{ sourceLanguage: 'en', targetLanguage: 'es', modelIds: ['m-shared'] }],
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
			affectedPairs: [{ sourceLanguage: 'en', targetLanguage: 'es', modelIds: ['m-shared'] }],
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
			affectedPairs: [],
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
			affectedPairs: [],
		});
		await expect(operations.deletePairModels('de', 'fr')).resolves.toEqual({
			deletedModelIds: [],
			keptModelIds: [],
			failedModelIds: [],
			affectedPairs: [],
		});
		expect(manager.deleteModel).not.toHaveBeenCalled();
	});

	it('force deletes shared models and names every affected pair', async () => {
		const catalog = createCatalogFixture(
			[
				{ sourceLanguage: 'en', targetLanguage: 'ru' },
				{ sourceLanguage: 'en', targetLanguage: 'es' },
				{ sourceLanguage: 'de', targetLanguage: 'es' },
			],
			{
				'en>ru': ['en-shared'],
				'en>es': ['en-shared'],
				'de>es': ['de-en', 'en-shared'],
			},
		);
		const manager = createManagerFixture({ 'en-shared': 'installed' });
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.deletePairModels('en', 'ru', true)).resolves.toEqual({
			deletedModelIds: ['en-shared'],
			keptModelIds: [],
			failedModelIds: [],
			affectedPairs: [
				{ sourceLanguage: 'en', targetLanguage: 'es', modelIds: ['en-shared'] },
				{ sourceLanguage: 'de', targetLanguage: 'es', modelIds: ['en-shared'] },
			],
		});

		expect(manager.deleteModel).toHaveBeenCalledWith('en-shared');
	});

	it('protects a model reached only through another pair pivot route', async () => {
		const catalog = createCatalogFixture(
			[
				{ sourceLanguage: 'en', targetLanguage: 'ru' },
				{ sourceLanguage: 'de', targetLanguage: 'es' },
			],
			{
				'en>ru': ['en-ru'],
				'de>es': ['de-en', 'en-ru'],
			},
		);
		const manager = createManagerFixture({ 'en-ru': 'installed' });
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.deletePairModels('en', 'ru')).resolves.toEqual({
			deletedModelIds: [],
			keptModelIds: ['en-ru'],
			failedModelIds: [],
			affectedPairs: [{ sourceLanguage: 'de', targetLanguage: 'es', modelIds: ['en-ru'] }],
		});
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

		await expect(operations.cancelPairDownload('en', 'ru', 'page:1')).resolves.toEqual({
			cancelledModelIds: ['m-downloading'],
		});

		expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
		expect(manager.cancelDownload).toHaveBeenCalledWith('op-m-downloading', 'page:1');
	});

	it('reports only downloads actually cancelled by the consumer', async () => {
		const catalog = createCatalogFixture([{ sourceLanguage: 'en', targetLanguage: 'ru' }], {
			'en>ru': ['m-downloading'],
		});
		const manager = createManagerFixture({ 'm-downloading': 'downloading' });
		vi.mocked(manager.cancelDownload).mockResolvedValueOnce({ cancelled: false });
		const operations = createPairModelOperations({ catalog, manager });

		await expect(operations.cancelPairDownload('en', 'ru', 'page:1')).resolves.toEqual({
			cancelledModelIds: [],
		});
	});
});
