// Test-only fixtures mirroring the Node generator's output so catalog tests can build
// structurally valid catalogs without network access.

import type { ModelFileRole } from '@/engine/protocol';

import { sha256HexOfJson } from './canonical-json';
import { sha256Hex } from './sha256';
import { buildRevisionManifest } from './types';

export const TEST_ATTACHMENT_BASE_URL = 'https://firefox-settings-attachments.cdn.mozilla.net/';
export const TEST_CATALOG_POLICY_VERSION = 'test-policy-1';
export const TEST_CATALOG_VERSION = '1791321468865';

export function createTestFileRaw(
	modelId: string,
	role: string,
	overrides: Record<string, unknown> = {},
): Record<string, unknown> {
	const fileId = (overrides['id'] as string | undefined) ?? `${role}.${modelId.replace('-', '')}`;
	const contentDigest = sha256Hex(new TextEncoder().encode(`${modelId}:${role}:content`));
	const sourceDigest = sha256Hex(new TextEncoder().encode(`${modelId}:${role}:source`));

	return {
		id: fileId,
		role,
		sizeBytes: 4096,
		sha256: contentDigest,
		sources: [
			{
				provider: 'mozilla',
				url: `${TEST_ATTACHMENT_BASE_URL}main-workspace/translations-models-v2/${fileId}.zst`,
				sizeBytes: 2048,
				sha256: sourceDigest,
				encoding: 'zstd',
			},
		],
		provenance: { recordId: `record-${fileId}`, lastModified: 1791321468865 },
		...overrides,
	};
}

export function createTestModelRaw(
	options: {
		id?: string;
		sourceLanguage?: string;
		targetLanguage?: string;
		architecture?: string;
		modelFormatVersion?: string;
		gemmPrecision?: 'int8shiftAlphaAll' | 'int8shiftAll';
		revision?: string;
		files?: unknown[];
		overrides?: Record<string, unknown>;
	} = {},
): Record<string, unknown> {
	const id = options.id ?? 'en-es';
	const [derivedSource, derivedTarget] = id.split('-');
	const sourceLanguage = options.sourceLanguage ?? derivedSource ?? id;
	const targetLanguage = options.targetLanguage ?? derivedTarget ?? id;
	const architecture = options.architecture ?? 'base-memory';
	const modelFormatVersion = options.modelFormatVersion ?? '3.0';
	const gemmPrecision = options.gemmPrecision ?? 'int8shiftAlphaAll';

	const files = options.files ?? [
		createTestFileRaw(id, 'model'),
		createTestFileRaw(id, 'lex'),
		createTestFileRaw(id, 'vocab'),
	];

	const manifest = buildRevisionManifest({
		id,
		sourceLanguage,
		targetLanguage,
		architecture,
		modelFormatVersion,
		gemmPrecision,
		files: (files as { role: ModelFileRole; sha256: string }[]).map((file) => ({
			role: file.role,
			sha256: file.sha256,
		})),
	});

	return {
		id,
		revision: options.revision ?? sha256HexOfJson(manifest),
		name: `Test ${id}`,
		sourceLanguage,
		targetLanguage,
		architecture,
		upstreamVersion: '3.0',
		runtimeCompatibility: { modelFormatVersion, gemmPrecision },
		files,
		license: { spdxId: 'MPL-2.0', url: 'https://www.mozilla.org/MPL/2.0/' },
		...options.overrides,
	};
}

export function createTestCatalogRaw(
	options: {
		catalogPolicyVersion?: string;
		catalogVersion?: string;
		catalogDigest?: string;
		provenance?: Record<string, unknown>;
		models: unknown[];
		overrides?: Record<string, unknown>;
	} = { models: [createTestModelRaw()] },
): Record<string, unknown> {
	const models = options.models;
	const catalogPolicyVersion = options.catalogPolicyVersion ?? TEST_CATALOG_POLICY_VERSION;

	const digest = sha256HexOfJson({
		schemaVersion: 1,
		catalogPolicyVersion,
		models,
	});

	return {
		schemaVersion: 1,
		catalogPolicyVersion,
		catalogVersion: options.catalogVersion ?? TEST_CATALOG_VERSION,
		catalogDigest: options.catalogDigest ?? digest,
		provenance: {
			bucket: 'main',
			collection: 'translations-models-v2',
			attachmentBaseUrl: TEST_ATTACHMENT_BASE_URL,
			...options.provenance,
		},
		models,
		...options.overrides,
	};
}
