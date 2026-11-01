import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import catalogJson from './catalog.json';
import { createModelCatalog } from './index';

const TEST_ARTIFACT_PATHS: Record<string, string> = {
	'en-es': '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin',
	'uk-en': '.cache/bergamot-test-models/uk-en/model.uken.intgemm.alphas.bin',
};

const artifactsAvailable = Object.values(TEST_ARTIFACT_PATHS).every((path) =>
	existsSync(join(process.cwd(), path)),
);

describe.skipIf(!artifactsAvailable)('bundled model catalog integration', () => {
	it('validates and exposes the bundled catalog', () => {
		const result = createModelCatalog(catalogJson);

		expect(result.success).toBe(true);
		if (result.success) {
			const modelIds = result.data.listModels().map((model) => model.id);

			expect(modelIds).toEqual(
				expect.arrayContaining([
					'en-es',
					'es-en',
					'en-de',
					'de-en',
					'en-fr',
					'fr-en',
					'en-uk',
					'uk-en',
				]),
			);
		}
	});

	it.each(Object.entries(TEST_ARTIFACT_PATHS))(
		'references the real %s artifacts on disk',
		async (modelId, modelPath) => {
			const result = createModelCatalog(catalogJson);
			if (!result.success) {
				throw new Error(result.error.message);
			}

			const model = result.data.findModel(modelId);
			expect(model).toBeDefined();

			const weightsFile = model?.files.find((file) => file.role === 'model');
			expect(weightsFile).toBeDefined();

			const bytes = await readFile(join(process.cwd(), modelPath));
			expect(bytes.byteLength).toBe(weightsFile?.sizeBytes);
			expect(createHash('sha256').update(bytes).digest('hex')).toBe(weightsFile?.sha256);
		},
	);

	it('resolves direct and pivot routes over the bundled catalog', () => {
		const result = createModelCatalog(catalogJson);
		if (!result.success) {
			throw new Error(result.error.message);
		}

		const api = result.data;

		const direct = api.resolveRouteCandidates('en', 'es');
		expect(direct.status).toBe('supported');
		if (direct.status === 'supported') {
			expect(direct.candidates[0]?.kind).toBe('direct');
			expect(direct.candidates[0]?.route.modelIds).toEqual(['en-es']);
		}

		const pivot = api.resolveRouteCandidates('de', 'es');
		expect(pivot.status).toBe('supported');
		if (pivot.status === 'supported') {
			expect(pivot.candidates.some((candidate) => candidate.kind === 'pivot')).toBe(true);
		}

		expect(api.resolveRouteCandidates('en', 'zh-hans')).toEqual({ status: 'unsupported' });
	});
});
