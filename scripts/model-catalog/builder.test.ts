import { describe, expect, it } from 'vitest';

import { MODEL_FILE_ROLES } from '@/engine/protocol';
import { sha256HexOfJson } from '@/models/canonical-json';
import { validateModelCatalog } from '@/models/catalog-schema';

import {
	CATALOG_POLICY_VERSION,
	SUPPORTED_MODEL_ROLES,
	buildModelCatalog,
	canonicalJson,
	CatalogGenerationError,
	sha256HexOfBytes,
	summarizeGroups,
} from './builder.mjs';

const ATTACHMENT_BASE_URL = 'https://firefox-settings-attachments.cdn.mozilla.net/';
const SNAPSHOT_TIMESTAMP = 1791321468865;

function digest(seed: string): string {
	return sha256HexOfBytes(new TextEncoder().encode(seed));
}

function createRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	const fileType = (overrides['fileType'] as string | undefined) ?? 'model';
	const id = (overrides['id'] as string | undefined) ?? `record-${fileType}`;

	return {
		id,
		name: `${fileType}.enes.${fileType === 'model' ? 'intgemm.alphas.bin' : 'spm'}`,
		schema: 1791319027662,
		version: '3.0',
		fileType,
		attachment: {
			hash: digest(`attachment-${id}`),
			size: 1024,
			filename: `${id}.zst`,
			location: `main-workspace/translations-models-v2/20261102000000--${id}.zst`,
			mimetype: 'application/zstd',
		},
		architecture: 'base-memory',
		sourceLanguage: 'en',
		targetLanguage: 'es',
		decompressedHash: digest(`decompressed-${id}`),
		decompressedSize: 4096,
		filter_expression: '',
		last_modified: 1791321468865,
		...overrides,
	};
}

function createModelTrio(overrides: Record<string, unknown> = {}): Record<string, unknown>[] {
	return [
		createRecord({ ...overrides }),
		createRecord({ fileType: 'lex', ...overrides }),
		createRecord({ fileType: 'vocab', ...overrides }),
	];
}

function buildCatalog(records: Record<string, unknown>[]) {
	return buildModelCatalog({
		records,
		attachmentBaseUrl: ATTACHMENT_BASE_URL,
		snapshotTimestamp: SNAPSHOT_TIMESTAMP,
	});
}

describe('builder', () => {
	it('keeps the supported role list in sync with the worker contract', () => {
		expect(SUPPORTED_MODEL_ROLES).toEqual([...MODEL_FILE_ROLES]);
	});

	it('assembles one model from a group of file records', () => {
		const catalog = buildCatalog(createModelTrio());

		const models = catalog['models'] as Record<string, unknown>[];
		expect(models).toHaveLength(1);

		const model = models[0]!;
		expect(model['id']).toBe('en-es');
		expect(model['sourceLanguage']).toBe('en');
		expect(model['targetLanguage']).toBe('es');
		expect(model['architecture']).toBe('base-memory');
		expect(model['upstreamVersion']).toBe('3.0');
		expect(model['runtimeCompatibility']).toEqual({
			modelFormatVersion: '3.0',
			gemmPrecision: 'int8shiftAlphaAll',
		});
		expect(model['name']).toBe('English to Spanish');

		const files = model['files'] as Record<string, unknown>[];
		expect(files.map((file) => file['role'])).toEqual(['lex', 'model', 'vocab']);
	});

	it('produces a catalog that the TypeScript validator accepts', () => {
		const catalog = buildCatalog(createModelTrio());

		const result = validateModelCatalog(catalog);

		expect(result.success).toBe(true);
	});

	it('computes the digest identically to the TypeScript implementation', () => {
		const catalog = buildCatalog(createModelTrio());

		const expectedDigest = sha256HexOfJson({
			schemaVersion: catalog['schemaVersion'],
			catalogPolicyVersion: catalog['catalogPolicyVersion'],
			models: catalog['models'],
		});

		expect(catalog['catalogDigest']).toBe(expectedDigest);
		expect(catalog['catalogPolicyVersion']).toBe(CATALOG_POLICY_VERSION);
	});

	it('builds attachment URLs from the base URL and the record location', () => {
		const catalog = buildCatalog(createModelTrio());

		const files = (catalog['models'] as Record<string, unknown>[])[0]!['files'] as Record<
			string,
			unknown
		>[];
		const sources = files[0]!['sources'] as Record<string, unknown>[];

		expect(sources[0]!['provider']).toBe('mozilla');
		expect(sources[0]!['url']).toBe(
			`${ATTACHMENT_BASE_URL}main-workspace/translations-models-v2/20261102000000--record-lex.zst`,
		);
		expect(sources[0]!['sha256']).toBe(digest('attachment-record-lex'));
	});

	it('normalizes a base URL without a trailing slash', () => {
		const catalog = buildModelCatalog({
			records: createModelTrio(),
			attachmentBaseUrl: 'https://firefox-settings-attachments.cdn.mozilla.net',
			snapshotTimestamp: SNAPSHOT_TIMESTAMP,
		});

		expect(catalog['provenance']).toMatchObject({ attachmentBaseUrl: `${ATTACHMENT_BASE_URL}` });
	});

	it('sorts models deterministically and reproduces output byte for byte', () => {
		const records = [
			...createModelTrio(),
			...createModelTrio({ sourceLanguage: 'en', targetLanguage: 'de' }).map((record) => ({
				...record,
				name: String(record['name']).replace('enes', 'ende'),
			})),
		];

		const first = buildCatalog(records);
		const second = buildCatalog(records);

		expect(JSON.stringify(first)).toBe(JSON.stringify(second));
		expect((first['models'] as Record<string, unknown>[]).map((model) => model['id'])).toEqual([
			'en-de',
			'en-es',
		]);
	});

	it('canonically orders object keys', () => {
		expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');

		// Unicode code units, not locale collation: 'A' (0x41) precedes 'a' (0x61).
		expect(canonicalJson({ a: 1, A: 2 })).toBe('{"A":2,"a":1}');
	});

	it('excludes records with a non-empty filter_expression', () => {
		const records = [
			...createModelTrio(),
			createRecord({
				id: 'record-lex-nightly',
				fileType: 'lex',
				filter_expression: 'env.channel == "nightly"',
			}),
		];

		const catalog = buildCatalog(records);

		const models = catalog['models'] as Record<string, unknown>[];
		expect(models).toHaveLength(1);
		expect((models[0]!['files'] as Record<string, unknown>[]).map((file) => file['role'])).toEqual([
			'lex',
			'model',
			'vocab',
		]);
	});

	it('treats a missing or null filter_expression as not equivalent to an allowed empty one', () => {
		const missing = createModelTrio().map((record) => ({
			...record,
			filter_expression: undefined,
		}));

		expect(() => buildCatalog(missing)).toThrow(/No compatible models were discovered/);
	});

	it('excludes tombstone records', () => {
		const records = createModelTrio().map((record) =>
			record['fileType'] === 'lex' ? { ...record, deleted: true } : record,
		);

		expect(() => buildCatalog(records)).toThrow(CatalogGenerationError);
	});

	it('excludes publication versions without a verified profile', () => {
		const records = createModelTrio().map((record) => ({ ...record, version: '4.0' }));

		expect(() => buildCatalog(records)).toThrow(/No compatible models were discovered/);
	});

	it('includes publication versions with a verified profile', () => {
		const records = createModelTrio().map((record) => ({ ...record, version: '3.1' }));

		const catalog = buildCatalog(records);

		const models = catalog['models'] as Record<string, unknown>[];
		expect(models).toHaveLength(1);
		expect(models[0]!['upstreamVersion']).toBe('3.1');
		expect(models[0]!['runtimeCompatibility']).toEqual({
			modelFormatVersion: '3.1',
			gemmPrecision: 'int8shiftAlphaAll',
		});
	});

	it('keeps the newest verified publication version when several exist', () => {
		const records = [
			...createModelTrio(),
			...createModelTrio().map((record) => ({
				...record,
				version: '3.1',
				id: `${record['id']}-v31`,
			})),
		];
		const log: string[] = [];

		const catalog = buildModelCatalog({
			records,
			attachmentBaseUrl: ATTACHMENT_BASE_URL,
			snapshotTimestamp: SNAPSHOT_TIMESTAMP,
			log: (message) => log.push(message),
		});

		const models = catalog['models'] as Record<string, unknown>[];
		expect(models).toHaveLength(1);
		expect(models[0]!['upstreamVersion']).toBe('3.1');
		expect(log.some((message) => message.includes("keeping 'base-memory' v3.1"))).toBe(true);
	});

	it('tolerates per-record schema values inside one group and does not copy them', () => {
		const records = createModelTrio().map((record, index) => ({
			...record,
			schema: 1791319027000 + index,
		}));

		const catalog = buildCatalog(records);

		expect(catalog['models']).toHaveLength(1);

		const files = (catalog['models'] as Record<string, unknown>[])[0]!['files'] as Record<
			string,
			unknown
		>[];
		expect(files.every((file) => !('schema' in file))).toBe(true);
	});

	it('fails on a non-numeric schema value', () => {
		const records = createModelTrio().map((record) =>
			record['fileType'] === 'vocab' ? { ...record, schema: 'broken' } : record,
		);

		expect(() => buildCatalog(records)).toThrow(/'schema' must be a safe integer/);
	});

	it('skips qualityModel records with a warning and builds the model without them', () => {
		const log: string[] = [];
		const records = [...createModelTrio(), createRecord({ fileType: 'qualityModel' })];

		const catalog = buildModelCatalog({
			records,
			attachmentBaseUrl: ATTACHMENT_BASE_URL,
			snapshotTimestamp: SNAPSHOT_TIMESTAMP,
			log: (message) => log.push(message),
		});

		expect((catalog['models'] as Record<string, unknown>[])[0]!['files']).toHaveLength(3);
		expect(log.some((message) => message.includes('qualityModel'))).toBe(true);
	});

	it('fails on an unknown file type', () => {
		const records = [...createModelTrio(), createRecord({ fileType: 'telemetry' })];

		expect(() => buildCatalog(records)).toThrow(/unknown file type 'telemetry'/);
	});

	it('fails on duplicate roles within a group', () => {
		const records = [...createModelTrio(), createRecord({ id: 'record-model-2' })];

		expect(() => buildCatalog(records)).toThrow(/duplicate role 'model'/);
	});

	it('fails on an incomplete file set', () => {
		const records = [createRecord(), createRecord({ fileType: 'lex' })];

		expect(() => buildCatalog(records)).toThrow(/does not form a complete model/);
	});

	it('excludes weight formats without an executable fixture instead of banning them', () => {
		const records = [
			...createModelTrio(),
			...createModelTrio({ sourceLanguage: 'en', targetLanguage: 'de' }).map((record) => ({
				...record,
				name: String(record['name']).replace('enes', 'ende').replace('alphas.bin', 'intgemm8.bin'),
			})),
		];
		const log: string[] = [];

		const catalog = buildModelCatalog({
			records,
			attachmentBaseUrl: ATTACHMENT_BASE_URL,
			snapshotTimestamp: SNAPSHOT_TIMESTAMP,
			log: (message) => log.push(message),
		});

		const models = catalog['models'] as Record<string, unknown>[];
		expect(models.map((model) => model['id'])).toEqual(['en-es']);
		expect(
			log.some(
				(message) => message.includes('int8shiftAll') && message.includes('no executable fixture'),
			),
		).toBe(true);
	});

	it('rejects model weights with an unrecognized filename pattern', () => {
		const records = createModelTrio().map((record) =>
			record['fileType'] === 'model' ? { ...record, name: 'model.enes.custom.bin' } : record,
		);

		expect(() => buildCatalog(records)).toThrow(/do not match any weight format/);
	});

	it('fails on a wrong attachment mimetype', () => {
		const records = createModelTrio().map((record) =>
			record['fileType'] === 'vocab'
				? {
						...record,
						attachment: {
							...(record['attachment'] as Record<string, unknown>),
							mimetype: 'application/gzip',
						},
					}
				: record,
		);

		expect(() => buildCatalog(records)).toThrow(/mimetype/);
	});

	it('fails on a missing attachment', () => {
		const records = createModelTrio().map((record) =>
			record['fileType'] === 'lex' ? { ...record, attachment: undefined } : record,
		);

		expect(() => buildCatalog(records)).toThrow(/'attachment'/);
	});

	it.each([
		['an absolute URL', 'https://evil.example.com/main.zst'],
		['a rooted path', '/main-workspace/x.zst'],
	])('fails on %s as attachment location', (_description, location) => {
		const records = createModelTrio().map((record) =>
			record['fileType'] === 'vocab'
				? {
						...record,
						attachment: { ...(record['attachment'] as Record<string, unknown>), location },
					}
				: record,
		);

		expect(() => buildCatalog(records)).toThrow(/relative path/);
	});

	it('discovers every eligible direction without a fixed language list', () => {
		const records = [
			...createModelTrio(),
			...createModelTrio({ sourceLanguage: 'fr', targetLanguage: 'en' }).map((record) => ({
				...record,
				name: String(record['name']).replace('enes', 'fren'),
			})),
		];

		const catalog = buildCatalog(records);

		expect((catalog['models'] as Record<string, unknown>[]).map((model) => model['id'])).toEqual([
			'en-es',
			'fr-en',
		]);
	});

	it('keeps one entry per direction and prefers the highest-quality architecture', () => {
		const records = [
			...createModelTrio({ architecture: 'tiny' }),
			...createModelTrio({ architecture: 'base' }).map((record) => ({
				...record,
				id: `${record['id']}-base`,
			})),
			...createModelTrio().map((record) => ({ ...record, id: `${record['id']}-bm` })),
		];
		const log: string[] = [];

		const catalog = buildModelCatalog({
			records,
			attachmentBaseUrl: ATTACHMENT_BASE_URL,
			snapshotTimestamp: SNAPSHOT_TIMESTAMP,
			log: (message) => log.push(message),
		});

		const models = catalog['models'] as Record<string, unknown>[];
		expect(models).toHaveLength(1);
		expect(models[0]!['architecture']).toBe('base-memory');
		expect(log.filter((message) => message.includes("keeping 'base-memory' v3.0"))).toHaveLength(2);
	});

	it('includes every architecture that passes the compatibility gates', () => {
		const records = [
			...createModelTrio(),
			...createModelTrio({ sourceLanguage: 'en', targetLanguage: 'de', architecture: 'base' }).map(
				(record) => ({ ...record, name: String(record['name']).replace('enes', 'ende') }),
			),
		];

		const catalog = buildCatalog(records);

		const models = catalog['models'] as Record<string, unknown>[];
		expect(models.map((model) => model['id'])).toEqual(['en-de', 'en-es']);
		expect(models[0]!['architecture']).toBe('base');
	});

	it('summarizes groups with their policy disposition', () => {
		const records = [
			...createModelTrio(),
			createRecord({
				id: 'record-lex-nightly',
				fileType: 'lex',
				filter_expression: 'env.channel == "nightly"',
			}),
		];

		const summary = summarizeGroups(records);

		expect(summary).toHaveLength(2);
		expect(summary[0]).toMatchObject({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			disposition: 'ok',
		});
		expect(summary[1]?.disposition).toContain('not recognized');
	});

	it('reports classification errors instead of marking a group as ok', () => {
		const records = [
			...createModelTrio(),
			createRecord({ id: 'record-telemetry', fileType: 'telemetry' }),
		];

		const summary = summarizeGroups(records);

		expect(summary).toHaveLength(1);
		expect(summary[0]?.disposition).toContain('error');
		expect(summary[0]?.disposition).toContain('unknown file type');
	});
});
