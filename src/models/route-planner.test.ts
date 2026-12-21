import { describe, expect, it } from 'vitest';

import { resolveRouteCandidates, selectInstalledRoute } from './route-planner';
import { candidateLanguages, candidateModelIds, candidateRoute } from './route-candidate';
import { assertRouteCandidate, candidateModels } from './testing';
import type { RouteCandidate } from './route-candidate';
import type { ModelCatalogEntry } from './types';

const OPTIONS = { supportedModelFormatVersions: ['3.0'] };

function createEntry(id: string, overrides: Partial<ModelCatalogEntry> = {}): ModelCatalogEntry {
	const [sourceLanguage = id, targetLanguage = id] = id.split('-');

	return {
		id,
		revision: `${id}-revision`,
		name: id,
		sourceLanguage,
		targetLanguage,
		architecture: 'base-memory',
		upstreamVersion: '3.0',
		runtimeCompatibility: { modelFormatVersion: '3.0', gemmPrecision: 'int8shiftAlphaAll' },
		files: [],
		license: { spdxId: 'MPL-2.0', url: 'https://www.mozilla.org/MPL/2.0/' },
		...overrides,
	};
}

function expectCandidateInvariant(candidate: RouteCandidate): void {
	assertRouteCandidate(candidate);
	expect(candidateModelIds(candidate)).toEqual(candidateModels(candidate).map((model) => model.id));
}

describe('resolveRouteCandidates', () => {
	it('resolves a direct route', () => {
		const resolution = resolveRouteCandidates([createEntry('en-es')], 'en', 'es', OPTIONS);

		expect(resolution.status).toBe('supported');
		if (resolution.status === 'supported') {
			expect(resolution.candidates).toHaveLength(1);

			const candidate = resolution.candidates[0];
			expect(candidate?.kind).toBe('direct');
			expect(candidateRoute(candidate!)).toEqual({
				languages: ['en', 'es'],
				modelIds: ['en-es'],
			});

			if (candidate !== undefined) {
				expectCandidateInvariant(candidate);
			}
		}
	});

	it('resolves requested locales to catalog languages', () => {
		const resolution = resolveRouteCandidates([createEntry('en-es')], 'en-US', 'es', OPTIONS);

		expect(resolution.status).toBe('supported');
		if (resolution.status === 'supported') {
			expect(candidateLanguages(resolution.candidates[0]!)).toEqual(['en', 'es']);
		}
	});

	it('prefers the direct route over a pivot route', () => {
		const models = [createEntry('de-es'), createEntry('en-es'), createEntry('de-en')];

		const resolution = resolveRouteCandidates(models, 'de', 'es', OPTIONS);

		expect(resolution.status).toBe('supported');
		if (resolution.status === 'supported') {
			const [directCandidate, pivotCandidate] = resolution.candidates;

			expect(resolution.candidates.map((candidate) => candidate.kind)).toEqual(['direct', 'pivot']);
			expect(candidateModelIds(directCandidate!)).toEqual(['de-es']);
			expect(candidateModelIds(pivotCandidate!)).toEqual(['de-en', 'en-es']);
			expect(candidateLanguages(pivotCandidate!)).toEqual(['de', 'en', 'es']);
		}
	});

	it('orders pivot languages deterministically', () => {
		const models = [
			createEntry('es-en'),
			createEntry('en-pl'),
			createEntry('es-fr'),
			createEntry('fr-pl'),
		];

		const resolution = resolveRouteCandidates(models, 'es', 'pl', OPTIONS);

		expect(resolution.status).toBe('supported');
		if (resolution.status === 'supported') {
			expect(resolution.candidates.map((candidate) => candidateLanguages(candidate))).toEqual([
				['es', 'en', 'pl'],
				['es', 'fr', 'pl'],
			]);
		}
	});

	it('does not chain more than one pivot', () => {
		const models = [createEntry('de-en'), createEntry('en-es'), createEntry('es-fr')];

		const resolution = resolveRouteCandidates(models, 'de', 'fr', OPTIONS);

		expect(resolution).toEqual({ status: 'unsupported' });
	});

	it('treats directions independently', () => {
		const resolution = resolveRouteCandidates([createEntry('en-es')], 'es', 'en', OPTIONS);

		expect(resolution).toEqual({ status: 'unsupported' });
	});

	it('reports an unsupported pair', () => {
		const resolution = resolveRouteCandidates([createEntry('en-es')], 'aa', 'zz', OPTIONS);

		expect(resolution).toEqual({ status: 'unsupported' });
	});

	it('reports identity pairs without looking for a model', () => {
		expect(resolveRouteCandidates([createEntry('en-es')], 'en', 'en', OPTIONS)).toEqual({
			status: 'identity',
		});

		const resolution = resolveRouteCandidates([createEntry('en-es')], 'en-us', 'en', OPTIONS);
		expect(resolution).toEqual({ status: 'identity' });

		// Identity is decided on the normalized tags alone, even for languages the
		// catalog does not know.
		expect(resolveRouteCandidates([], 'pt-PT', 'pt-PT', OPTIONS)).toEqual({
			status: 'identity',
		});
	});

	it('reports unsupported for unresolvable tags', () => {
		expect(resolveRouteCandidates([createEntry('en-es')], '!', 'es', OPTIONS)).toEqual({
			status: 'unsupported',
		});
	});

	it('filters models by the supported format versions', () => {
		const outdated = createEntry('en-es', {
			runtimeCompatibility: { modelFormatVersion: '2.0', gemmPrecision: 'int8shiftAlphaAll' },
		});

		expect(resolveRouteCandidates([outdated], 'en', 'es', OPTIONS)).toEqual({
			status: 'unsupported',
		});
		expect(
			resolveRouteCandidates([outdated], 'en', 'es', { supportedModelFormatVersions: ['2.0'] })
				.status,
		).toBe('supported');
	});

	it('excludes pivot routes with an incompatible leg', () => {
		const models = [
			createEntry('de-en'),
			createEntry('en-es', {
				runtimeCompatibility: { modelFormatVersion: '2.0', gemmPrecision: 'int8shiftAlphaAll' },
			}),
		];

		const resolution = resolveRouteCandidates(models, 'de', 'es', OPTIONS);

		expect(resolution).toEqual({ status: 'unsupported' });
	});
});

describe('selectInstalledRoute', () => {
	const candidates = (() => {
		const models = [createEntry('de-es'), createEntry('en-es'), createEntry('de-en')];
		const resolution = resolveRouteCandidates(models, 'de', 'es', OPTIONS);

		if (resolution.status !== 'supported') {
			throw new Error('fixture must resolve');
		}

		return resolution.candidates;
	})();

	const [direct, pivot] = candidates;
	if (direct === undefined || pivot === undefined) {
		throw new Error('fixture must produce a direct and a pivot candidate');
	}

	it('returns undefined when no candidate is installed without claiming the pair is unsupported', () => {
		expect(selectInstalledRoute(candidates, () => false)).toBeUndefined();
	});

	it('skips a candidate whose model is installed at an older revision', () => {
		const pivotModels = candidateModels(pivot);
		const installed = new Map<string, string>([
			[candidateModels(direct)[0]?.id ?? '', 'outdated-revision'],
			[pivotModels[0]?.id ?? '', pivotModels[0]?.revision ?? ''],
			[pivotModels[1]?.id ?? '', pivotModels[1]?.revision ?? ''],
		]);

		const selected = selectInstalledRoute(
			candidates,
			({ modelId, revision }) => installed.get(modelId) === revision,
		);

		expect(selected?.kind).toBe('pivot');
	});

	it('skips a partially installed pivot candidate', () => {
		const pivotFirstModel = candidateModels(pivot)[0];
		const installed = new Map<string, string>([
			[pivotFirstModel?.id ?? '', pivotFirstModel?.revision ?? ''],
		]);

		const selected = selectInstalledRoute(
			candidates,
			({ modelId, revision }) => installed.get(modelId) === revision,
		);

		expect(selected).toBeUndefined();
	});

	it('returns the first fully installed candidate and passes catalog revisions', () => {
		const installed = new Map<string, string>();
		for (const model of candidateModels(pivot)) {
			installed.set(model.id, model.revision);
		}

		const seenRefs: { modelId: string; revision: string }[] = [];
		const selected = selectInstalledRoute(candidates, (ref) => {
			seenRefs.push(ref);

			return installed.get(ref.modelId) === ref.revision;
		});

		expect(selected?.kind).toBe('pivot');

		const pivotFirstModel = candidateModels(pivot)[0];
		expect(seenRefs).toContainEqual({
			modelId: pivotFirstModel?.id,
			revision: pivotFirstModel?.revision,
		});
	});
});
