import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import catalogJson from './catalog.json';
import { createModelCatalog } from './catalog';
import { candidateModelIds } from './route-candidate';

// Every file role of the pinned test models must match its catalog entry — the test
// proves the bundled catalog describes the real artifacts, not just the weights.
const TEST_ARTIFACT_PATHS: Record<string, Record<string, string>> = {
	'en-es': {
		model: '.cache/bergamot-test-models/en-es/model.enes.intgemm.alphas.bin',
		lex: '.cache/bergamot-test-models/en-es/lex.50.50.enes.s2t.bin',
		vocab: '.cache/bergamot-test-models/en-es/vocab.enes.spm',
	},
	'uk-en': {
		model: '.cache/bergamot-test-models/uk-en/model.uken.intgemm.alphas.bin',
		lex: '.cache/bergamot-test-models/uk-en/lex.50.50.uken.s2t.bin',
		vocab: '.cache/bergamot-test-models/uk-en/vocab.uken.spm',
	},
	'en-zh-hans': {
		model: '.cache/bergamot-test-models/en-zh-hans/model.enzh.intgemm.alphas.bin',
		lex: '.cache/bergamot-test-models/en-zh-hans/lex.50.50.enzh.s2t.bin',
		srcvocab: '.cache/bergamot-test-models/en-zh-hans/srcvocab.enzh.spm',
		trgvocab: '.cache/bergamot-test-models/en-zh-hans/trgvocab.enzh.spm',
	},
	'en-gl': {
		model: '.cache/bergamot-test-models/en-gl-3.1/model.engl.intgemm.alphas.bin',
		lex: '.cache/bergamot-test-models/en-gl-3.1/lex.50.50.engl.s2t.bin',
		vocab: '.cache/bergamot-test-models/en-gl-3.1/vocab.engl.spm',
	},
	'en-ru': {
		model: '.cache/bergamot-test-models/en-ru-base/model.enru.intgemm.alphas.bin',
		lex: '.cache/bergamot-test-models/en-ru-base/lex.50.50.enru.s2t.bin',
		vocab: '.cache/bergamot-test-models/en-ru-base/vocab.enru.spm',
	},
};

const artifactsAvailable = Object.values(TEST_ARTIFACT_PATHS)
	.flatMap((paths) => Object.values(paths))
	.every((path) => existsSync(join(process.cwd(), path)));

describe('bundled model catalog', () => {
	// The catalog is an auto-discovered snapshot of every compatible upstream direction,
	// so assertions cover required directions instead of a fixed list.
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
			expect(candidateModelIds(direct.candidates[0]!)).toEqual(['en-es']);
		}

		const pivot = api.resolveRouteCandidates('de', 'es');
		expect(pivot.status).toBe('supported');
		if (pivot.status === 'supported') {
			expect(pivot.candidates.some((candidate) => candidate.kind === 'pivot')).toBe(true);
		}

		const splitVocab = api.resolveRouteCandidates('en', 'zh-hans');
		expect(splitVocab.status).toBe('supported');

		expect(api.resolveRouteCandidates('en', 'zz')).toEqual({ status: 'unsupported' });
	});
});

describe.skipIf(!artifactsAvailable)('bundled catalog artifact verification', () => {
	it.each(Object.entries(TEST_ARTIFACT_PATHS))(
		'references the real %s artifacts on disk',
		async (modelId, artifactPaths) => {
			const result = createModelCatalog(catalogJson);
			if (!result.success) {
				throw new Error(result.error.message);
			}

			const model = result.data.findModel(modelId);
			expect(model).toBeDefined();

			for (const [role, path] of Object.entries(artifactPaths)) {
				const file = model?.files.find((entry) => entry.role === role);
				expect(file, `${modelId} must have a '${role}' file entry`).toBeDefined();

				const bytes = await readFile(join(process.cwd(), path));
				expect(bytes.byteLength).toBe(file?.sizeBytes);
				expect(createHash('sha256').update(bytes).digest('hex')).toBe(file?.sha256);
			}
		},
	);
});
