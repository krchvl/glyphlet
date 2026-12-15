import { describe, expect, it } from 'vitest';

import { createModelCatalog, DEFAULT_SUPPORTED_MODEL_FORMAT_VERSIONS } from './catalog';
import { createTestModelRaw, createTestCatalogRaw, TEST_CATALOG_VERSION } from './testing';

function createApi(models: unknown[]) {
	const result = createModelCatalog(createTestCatalogRaw({ models }));

	if (!result.success) {
		throw new Error(`fixture catalog must validate: ${result.error.message}`);
	}

	return result.data;
}

describe('createModelCatalog', () => {
	it('rejects an invalid catalog', () => {
		const result = createModelCatalog({ schemaVersion: 2 });

		expect(result.success).toBe(false);
	});

	it('exposes catalog metadata and models', () => {
		const api = createApi([
			createTestModelRaw({ id: 'en-es' }),
			createTestModelRaw({ id: 'en-uk' }),
		]);

		expect(api.catalogVersion).toBe(TEST_CATALOG_VERSION);
		expect(api.listModels().map((model) => model.id)).toEqual(['en-es', 'en-uk']);
		expect(api.findModel('en-es')?.id).toBe('en-es');
		expect(api.findModel('missing')).toBeUndefined();
	});

	it('lists catalog pairs and supported pairs separately', () => {
		const incompatible = createTestModelRaw({ id: 'en-uk', modelFormatVersion: '2.0' });
		const api = createApi([createTestModelRaw({ id: 'en-es' }), incompatible]);

		expect(api.listCatalogPairs()).toEqual([
			{ sourceLanguage: 'en', targetLanguage: 'es' },
			{ sourceLanguage: 'en', targetLanguage: 'uk' },
		]);
		expect(api.listSupportedPairs()).toEqual([{ sourceLanguage: 'en', targetLanguage: 'es' }]);
	});

	it('includes pivot-supported pairs in listSupportedPairs', () => {
		const api = createApi([
			createTestModelRaw({ id: 'en-es' }),
			createTestModelRaw({ id: 'de-en' }),
			createTestModelRaw({ id: 'en-de' }),
		]);

		expect(api.listSupportedPairs()).toContainEqual({ sourceLanguage: 'de', targetLanguage: 'es' });
		expect(api.listSupportedPairs()).toContainEqual({ sourceLanguage: 'en', targetLanguage: 'es' });
	});

	it('lists pivot-supported pairs as executable', () => {
		const api = createApi([
			createTestModelRaw({ id: 'en-es' }),
			createTestModelRaw({ id: 'de-en' }),
			createTestModelRaw({ id: 'en-de' }),
		]);

		expect(api.listExecutablePairs()).toContainEqual({
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});
		expect(api.listExecutablePairs()).toContainEqual({
			sourceLanguage: 'de',
			targetLanguage: 'es',
		});
	});

	it('uses the default supported format versions', () => {
		expect(DEFAULT_SUPPORTED_MODEL_FORMAT_VERSIONS).toEqual(['3.0', '3.1']);
	});

	it('resolves routes and normalizes languages through the facade', () => {
		const api = createApi([
			createTestModelRaw({ id: 'en-es' }),
			createTestModelRaw({ id: 'en-uk' }),
		]);

		const resolution = api.resolveRouteCandidates('en-US', 'es');
		expect(resolution.status).toBe('supported');

		expect(api.normalizeLanguage('uk-UA')).toBe('uk');
		expect(api.normalizeLanguage('zh-hans')).toBeUndefined();
	});

	it('returns source lists in priority order', () => {
		const api = createApi([createTestModelRaw({ id: 'en-es' })]);
		const file = api.findModel('en-es')?.files[0];

		const sources = api.resolveFileSources('en-es', file?.id ?? '');

		expect(sources).toHaveLength(1);
		expect(sources?.[0]?.provider).toBe('mozilla');
		expect(api.resolveFileSources('en-es', 'missing-file')).toBeUndefined();
		expect(api.resolveFileSources('missing', 'anything')).toBeUndefined();
	});

	it('answers a repeated pair from the same resolution', () => {
		const api = createApi([
			createTestModelRaw({ id: 'en-es' }),
			createTestModelRaw({ id: 'de-en' }),
			createTestModelRaw({ id: 'en-de' }),
		]);

		const first = api.resolveRouteCandidates('de', 'es');
		const second = api.resolveRouteCandidates('de', 'es');

		expect(second).toBe(first);
		expect(api.resolveRouteCandidates('es', 'de')).not.toBe(first);
	});

	it('freezes returned structures', () => {
		const api = createApi([createTestModelRaw({ id: 'en-es' })]);

		expect(Object.isFrozen(api.listModels())).toBe(true);

		const model = api.listModels()[0];
		expect(Object.isFrozen(model)).toBe(true);
		expect(Object.isFrozen(model?.files)).toBe(true);
		expect(Object.isFrozen(model?.files[0]?.sources)).toBe(true);
		expect(Object.isFrozen(api.listCatalogPairs())).toBe(true);
	});
});
