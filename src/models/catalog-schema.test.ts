import { describe, expect, it } from 'vitest';

import { sha256HexOfJson } from './canonical-json';
import { validateModelCatalog } from './catalog-schema';
import { createTestCatalogRaw, createTestFileRaw, createTestModelRaw } from './testing';

describe('validateModelCatalog', () => {
	it('accepts a structurally valid catalog', () => {
		const raw = createTestCatalogRaw({
			models: [createTestModelRaw(), createTestModelRaw({ id: 'en-uk' })],
		});

		const result = validateModelCatalog(raw);

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.models).toHaveLength(2);
			expect(result.data.schemaVersion).toBe(1);
			expect(result.data.provenance.bucket).toBe('main');
		}
	});

	it('rejects a tampered catalog digest', () => {
		const raw = createTestCatalogRaw();
		const models = raw['models'] as Record<string, unknown>[];
		models[0]!['name'] = 'Tampered name';

		const result = validateModelCatalog(raw);

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.message).toContain('catalogDigest');
		}
	});

	it('rejects a non-hex catalog digest', () => {
		const raw = createTestCatalogRaw({
			models: [createTestModelRaw()],
			catalogDigest: 'not-a-digest',
		});

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it.each([
		['schemaVersion', { models: [createTestModelRaw()], overrides: { schemaVersion: 2 } }],
		[
			'catalogPolicyVersion',
			{ models: [createTestModelRaw()], overrides: { catalogPolicyVersion: '' } },
		],
		['catalogVersion', { models: [createTestModelRaw()], overrides: { catalogVersion: '' } }],
	])('rejects an invalid %s', (_field, options) => {
		const raw = createTestCatalogRaw(options);

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects a non-HTTPS attachmentBaseUrl', () => {
		const raw = createTestCatalogRaw({
			models: [createTestModelRaw()],
			provenance: { attachmentBaseUrl: 'http://firefox-settings-attachments.cdn.mozilla.net/' },
		});

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects an empty models array', () => {
		const raw = createTestCatalogRaw({ models: [] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects an id that does not match the language pair', () => {
		const model = createTestModelRaw({ id: 'en-es' });
		model['id'] = 'de-fr';

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects malformed language codes', () => {
		const raw = createTestCatalogRaw({
			models: [createTestModelRaw({ overrides: { sourceLanguage: 'EN' } })],
		});

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects duplicate model pairs', () => {
		const raw = createTestCatalogRaw({
			models: [createTestModelRaw({ id: 'en-es' }), createTestModelRaw({ id: 'en-es' })],
		});

		const result = validateModelCatalog(raw);

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.message).toContain('en-es');
		}
	});

	it('rejects a revision that does not match the identity manifest', () => {
		const model = createTestModelRaw({ id: 'en-es' });
		model['architecture'] = 'tiny';

		const raw = createTestCatalogRaw({ models: [model] });

		const result = validateModelCatalog(raw);

		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.message).toContain('revision');
		}
	});

	it('rejects an unsupported file role', () => {
		const model = createTestModelRaw({
			id: 'en-es',
			files: [
				createTestFileRaw('en-es', 'model'),
				createTestFileRaw('en-es', 'lex'),
				createTestFileRaw('en-es', 'vocab'),
				createTestFileRaw('en-es', 'qualityModel'),
			],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects duplicate file roles', () => {
		const model = createTestModelRaw({
			id: 'en-es',
			files: [
				createTestFileRaw('en-es', 'model'),
				createTestFileRaw('en-es', 'lex'),
				createTestFileRaw('en-es', 'vocab'),
				createTestFileRaw('en-es', 'vocab', { id: 'vocab2.enes.spm' }),
			],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects an incomplete file set', () => {
		const missingLex = createTestModelRaw({
			id: 'en-es',
			files: [createTestFileRaw('en-es', 'model'), createTestFileRaw('en-es', 'vocab')],
		});
		const missingVocab = createTestModelRaw({
			id: 'en-uk',
			files: [createTestFileRaw('en-uk', 'model'), createTestFileRaw('en-uk', 'lex')],
		});
		const ambiguousVocab = createTestModelRaw({
			id: 'en-de',
			files: [
				createTestFileRaw('en-de', 'model'),
				createTestFileRaw('en-de', 'lex'),
				createTestFileRaw('en-de', 'vocab'),
				createTestFileRaw('en-de', 'srcvocab'),
				createTestFileRaw('en-de', 'trgvocab'),
			],
		});

		expect(validateModelCatalog(createTestCatalogRaw({ models: [missingLex] })).success).toBe(
			false,
		);
		expect(validateModelCatalog(createTestCatalogRaw({ models: [missingVocab] })).success).toBe(
			false,
		);
		expect(validateModelCatalog(createTestCatalogRaw({ models: [ambiguousVocab] })).success).toBe(
			false,
		);
	});

	it('accepts a split vocabulary file set', () => {
		const model = createTestModelRaw({
			id: 'en-es',
			files: [
				createTestFileRaw('en-es', 'model'),
				createTestFileRaw('en-es', 'lex'),
				createTestFileRaw('en-es', 'srcvocab'),
				createTestFileRaw('en-es', 'trgvocab'),
			],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(true);
	});

	it.each([0, -1, 1.5])('rejects a non-positive or non-integer sizeBytes (%s)', (sizeBytes) => {
		const model = createTestModelRaw({
			id: 'en-es',
			files: [
				createTestFileRaw('en-es', 'model', { sizeBytes }),
				createTestFileRaw('en-es', 'lex'),
				createTestFileRaw('en-es', 'vocab'),
			],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects a non-HTTPS source URL', () => {
		const file = createTestFileRaw('en-es', 'model', {
			sources: [
				{
					provider: 'mozilla',
					url: 'http://firefox-settings-attachments.cdn.mozilla.net/main.zst',
					sizeBytes: 2048,
					sha256: 'a'.repeat(64),
					encoding: 'zstd',
				},
			],
		});
		const model = createTestModelRaw({
			id: 'en-es',
			files: [file, createTestFileRaw('en-es', 'lex'), createTestFileRaw('en-es', 'vocab')],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects a Mozilla source from a foreign host', () => {
		const file = createTestFileRaw('en-es', 'model', {
			sources: [
				{
					provider: 'mozilla',
					url: 'https://evil.example.com/main.zst',
					sizeBytes: 2048,
					sha256: 'a'.repeat(64),
					encoding: 'zstd',
				},
			],
		});
		const model = createTestModelRaw({
			id: 'en-es',
			files: [file, createTestFileRaw('en-es', 'lex'), createTestFileRaw('en-es', 'vocab')],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects a mirror source while the allowlist is empty', () => {
		const file = createTestFileRaw('en-es', 'model', {
			sources: [
				createTestFileRaw('en-es', 'model')['sources'],
				{
					provider: 'glyphlet-mirror',
					url: 'https://mirror.example.com/main.zst',
					sizeBytes: 2048,
					sha256: 'a'.repeat(64),
					encoding: 'zstd',
				},
			],
		});
		const model = createTestModelRaw({
			id: 'en-es',
			files: [file, createTestFileRaw('en-es', 'lex'), createTestFileRaw('en-es', 'vocab')],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects duplicate source providers', () => {
		const mozillaSource = (createTestFileRaw('en-es', 'model')['sources'] as unknown[])[0];
		const file = createTestFileRaw('en-es', 'model', {
			sources: [mozillaSource, { ...(mozillaSource as Record<string, unknown>) }],
		});
		const model = createTestModelRaw({
			id: 'en-es',
			files: [file, createTestFileRaw('en-es', 'lex'), createTestFileRaw('en-es', 'vocab')],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects a mirror source listed before the official source', () => {
		const file = {
			...createTestFileRaw('en-es', 'model'),
			sources: [
				{
					provider: 'glyphlet-mirror',
					url: 'https://mirror.example.com/main.zst',
					sizeBytes: 2048,
					sha256: 'a'.repeat(64),
					encoding: 'zstd',
				},
				{
					provider: 'mozilla',
					url: 'https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-models-v2/x.zst',
					sizeBytes: 2048,
					sha256: 'b'.repeat(64),
					encoding: 'zstd',
				},
			],
		};
		const model = createTestModelRaw({
			id: 'en-es',
			files: [file, createTestFileRaw('en-es', 'lex'), createTestFileRaw('en-es', 'vocab')],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects a wrong license SPDX id', () => {
		const raw = createTestCatalogRaw({
			models: [
				createTestModelRaw({
					overrides: { license: { spdxId: 'Apache-2.0', url: 'https://www.mozilla.org/MPL/2.0/' } },
				}),
			],
		});

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('rejects invalid provenance timestamps', () => {
		const file = createTestFileRaw('en-es', 'model', {
			provenance: { recordId: 'record-x', lastModified: -5 },
		});
		const model = createTestModelRaw({
			id: 'en-es',
			files: [file, createTestFileRaw('en-es', 'lex'), createTestFileRaw('en-es', 'vocab')],
		});

		const raw = createTestCatalogRaw({ models: [model] });

		expect(validateModelCatalog(raw).success).toBe(false);
	});

	it('preserves the models array order used for the digest', () => {
		const first = createTestModelRaw({ id: 'de-en' });
		const second = createTestModelRaw({ id: 'en-es' });
		const raw = createTestCatalogRaw({ models: [first, second] });

		const result = validateModelCatalog(raw);

		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.models.map((model) => model.id)).toEqual(['de-en', 'en-es']);
		}
	});

	it('computes the digest from the canonical serialization', () => {
		const raw = createTestCatalogRaw();
		const models = raw['models'];
		const expected = sha256HexOfJson({
			schemaVersion: 1,
			catalogPolicyVersion: raw['catalogPolicyVersion'],
			models,
		});

		expect(raw['catalogDigest']).toBe(expected);
	});
});
