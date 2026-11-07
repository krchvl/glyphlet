import { MODEL_FILE_ROLES } from '@/shared/engine-contracts';
import { createProtocolError } from '@/shared/messaging/protocol';
import { createErrorResult, createSuccessResult } from '@/shared/messaging/protocol';
import type { Result } from '@/shared/messaging/protocol';

import { sha256HexOfJson } from './canonical-json';
import {
	DOWNLOAD_SOURCE_ENCODINGS,
	DOWNLOAD_SOURCE_PROVIDERS,
	GEMM_PRECISIONS,
	buildRevisionManifest,
} from './types';
import type {
	GemmPrecision,
	ModelCatalog,
	ModelCatalogEntry,
	DownloadSource,
	ModelFileEntry,
} from './types';

// Empty on purpose: the MVP ships no mirror, so any mirror source is rejected until a
// reviewed mirror exists (models.md §5.3).
export const MIRROR_URL_HOST_ALLOWLIST: readonly string[] = [];

const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const LANGUAGE_CODE_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function fail(message: string): Result<never> {
	return createErrorResult(createProtocolError('INVALID_PAYLOAD', message));
}

function passed(): Result<void> {
	return createSuccessResult(undefined);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isPositiveSafeInteger(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isSha256Hex(value: unknown): value is string {
	return isNonEmptyString(value) && SHA256_HEX_PATTERN.test(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function parseHttpsUrl(value: unknown): URL | undefined {
	if (!isNonEmptyString(value)) {
		return undefined;
	}

	try {
		const url = new URL(value);

		return url.protocol === 'https:' ? url : undefined;
	} catch {
		return undefined;
	}
}

export function validateModelCatalog(value: unknown): Result<ModelCatalog> {
	if (!isRecord(value)) {
		return fail('Model catalog must be an object.');
	}

	if (value['schemaVersion'] !== 1) {
		return fail('Model catalog schemaVersion must be 1.');
	}

	const catalogPolicyVersion = value['catalogPolicyVersion'];
	if (!isNonEmptyString(catalogPolicyVersion)) {
		return fail('catalogPolicyVersion must be a non-empty string.');
	}

	const catalogVersion = value['catalogVersion'];
	if (!isNonEmptyString(catalogVersion)) {
		return fail('catalogVersion must be a non-empty string.');
	}

	const catalogDigest = value['catalogDigest'];
	if (!isSha256Hex(catalogDigest)) {
		return fail('catalogDigest must be a lowercase SHA-256 hex string.');
	}

	const digestResult = validateCatalogDigest(value);
	if (!digestResult.success) {
		return digestResult;
	}

	const provenance = value['provenance'];
	if (!isRecord(provenance)) {
		return fail('provenance must be an object.');
	}

	const bucket = provenance['bucket'];
	const collection = provenance['collection'];

	if (!isNonEmptyString(bucket) || !isNonEmptyString(collection)) {
		return fail('provenance.bucket and provenance.collection must be non-empty strings.');
	}

	const attachmentBaseUrlValue = provenance['attachmentBaseUrl'];
	if (!isNonEmptyString(attachmentBaseUrlValue)) {
		return fail('provenance.attachmentBaseUrl must be an HTTPS URL.');
	}

	const attachmentBaseUrl = parseHttpsUrl(attachmentBaseUrlValue);
	if (attachmentBaseUrl === undefined) {
		return fail('provenance.attachmentBaseUrl must be an HTTPS URL.');
	}

	if (!Array.isArray(value['models']) || value['models'].length === 0) {
		return fail('models must be a non-empty array.');
	}

	const seenModelIds = new Set<string>();
	const seenModelPairs = new Set<string>();
	const validatedModels: ModelCatalogEntry[] = [];

	for (const model of value['models']) {
		const modelResult = validateModelEntry(model, attachmentBaseUrl.host);
		if (!modelResult.success) {
			return modelResult;
		}

		const entry = modelResult.data;
		if (seenModelIds.has(entry.id)) {
			return fail(`Duplicate model id '${entry.id}'.`);
		}
		seenModelIds.add(entry.id);

		const pairKey = `${entry.sourceLanguage}-${entry.targetLanguage}`;
		if (seenModelPairs.has(pairKey)) {
			return fail(`Duplicate model language pair '${pairKey}'.`);
		}
		seenModelPairs.add(pairKey);

		validatedModels.push(entry);
	}

	return createSuccessResult({
		schemaVersion: 1,
		catalogPolicyVersion: catalogPolicyVersion,
		catalogVersion: catalogVersion,
		catalogDigest: catalogDigest,
		provenance: {
			bucket,
			collection,
			attachmentBaseUrl: attachmentBaseUrlValue,
		},
		models: validatedModels,
	});
}

function validateCatalogDigest(raw: Record<string, unknown>): Result<void> {
	const digestInput = {
		schemaVersion: raw['schemaVersion'],
		catalogPolicyVersion: raw['catalogPolicyVersion'],
		models: raw['models'],
	};
	const expectedDigest = sha256HexOfJson(digestInput);

	if (expectedDigest !== raw['catalogDigest']) {
		return fail('catalogDigest does not match the catalog contents.');
	}

	return passed();
}

function validateModelEntry(value: unknown, mozillaSourceHost: string): Result<ModelCatalogEntry> {
	if (!isRecord(value)) {
		return fail('Model entry must be an object.');
	}

	const id = value['id'];
	const sourceLanguage = value['sourceLanguage'];
	const targetLanguage = value['targetLanguage'];

	if (
		!isNonEmptyString(id) ||
		!isNonEmptyString(sourceLanguage) ||
		!isNonEmptyString(targetLanguage)
	) {
		return fail('Model id, sourceLanguage, and targetLanguage must be non-empty strings.');
	}

	if (!LANGUAGE_CODE_PATTERN.test(sourceLanguage) || !LANGUAGE_CODE_PATTERN.test(targetLanguage)) {
		return fail(`Model '${id}' has malformed language codes.`);
	}

	if (id !== `${sourceLanguage}-${targetLanguage}`) {
		return fail(`Model id '${id}' does not match its language pair.`);
	}

	const revision = value['revision'];
	if (!isSha256Hex(revision)) {
		return fail(`Model '${id}' revision must be a lowercase SHA-256 hex string.`);
	}

	const name = value['name'];
	if (!isNonEmptyString(name)) {
		return fail(`Model '${id}' name must be a non-empty string.`);
	}

	const architecture = value['architecture'];
	if (!isNonEmptyString(architecture)) {
		return fail(`Model '${id}' architecture must be a non-empty string.`);
	}

	const upstreamVersion = value['upstreamVersion'];
	if (!isNonEmptyString(upstreamVersion)) {
		return fail(`Model '${id}' upstreamVersion must be a non-empty string.`);
	}

	const runtimeCompatibility = value['runtimeCompatibility'];
	const modelFormatVersion = isRecord(runtimeCompatibility)
		? runtimeCompatibility['modelFormatVersion']
		: undefined;
	if (!isNonEmptyString(modelFormatVersion)) {
		return fail(
			`Model '${id}' runtimeCompatibility.modelFormatVersion must be a non-empty string.`,
		);
	}

	const gemmPrecision = isRecord(runtimeCompatibility)
		? runtimeCompatibility['gemmPrecision']
		: undefined;
	if (!isOneOf(gemmPrecision, GEMM_PRECISIONS)) {
		return fail(
			`Model '${id}' runtimeCompatibility.gemmPrecision must be one of: ` +
				`${GEMM_PRECISIONS.join(', ')}.`,
		);
	}

	const license = value['license'];
	if (!isRecord(license) || license['spdxId'] !== 'MPL-2.0') {
		return fail(`Model '${id}' license.spdxId must be 'MPL-2.0'.`);
	}

	const licenseUrl = license['url'];
	if (!isNonEmptyString(licenseUrl) || parseHttpsUrl(licenseUrl) === undefined) {
		return fail(`Model '${id}' license.url must be an HTTPS URL.`);
	}

	if (!Array.isArray(value['files']) || value['files'].length === 0) {
		return fail(`Model '${id}' files must be a non-empty array.`);
	}

	const seenFileIds = new Set<string>();
	const seenRoles = new Set<string>();
	const validatedFiles: ModelFileEntry[] = [];

	for (const file of value['files']) {
		const fileResult = validateModelFile(id, file, mozillaSourceHost);
		if (!fileResult.success) {
			return fileResult;
		}

		const fileEntry = fileResult.data;
		if (seenFileIds.has(fileEntry.id)) {
			return fail(`Model '${id}' has duplicate file id '${fileEntry.id}'.`);
		}
		seenFileIds.add(fileEntry.id);

		if (seenRoles.has(fileEntry.role)) {
			return fail(`Model '${id}' has duplicate file role '${fileEntry.role}'.`);
		}
		seenRoles.add(fileEntry.role);

		validatedFiles.push(fileEntry);
	}

	const fileSetResult = validateModelFileSet(id, seenRoles);
	if (!fileSetResult.success) {
		return fileSetResult;
	}

	const revisionResult = validateModelRevision(id, {
		sourceLanguage,
		targetLanguage,
		architecture,
		modelFormatVersion,
		gemmPrecision,
		revision,
		files: validatedFiles,
	});
	if (!revisionResult.success) {
		return revisionResult;
	}

	return createSuccessResult({
		id,
		revision,
		name,
		sourceLanguage,
		targetLanguage,
		architecture,
		upstreamVersion,
		runtimeCompatibility: { modelFormatVersion, gemmPrecision },
		files: validatedFiles,
		license: { spdxId: 'MPL-2.0', url: licenseUrl },
	});
}

function validateModelFileSet(modelId: string, roles: Set<string>): Result<void> {
	const hasModel = roles.has('model');
	const hasLex = roles.has('lex');
	const hasSharedVocab = roles.has('vocab');
	const hasSplitVocab = roles.has('srcvocab') && roles.has('trgvocab');
	const hasBothVocabKinds = hasSharedVocab && hasSplitVocab;

	if (!hasModel || !hasLex || (!hasSharedVocab && !hasSplitVocab) || hasBothVocabKinds) {
		return fail(
			`Model '${modelId}' files must include 'model' and 'lex' plus either 'vocab' or both ` +
				`'srcvocab' and 'trgvocab' (got: ${[...roles].sort().join(', ')}).`,
		);
	}

	return passed();
}

function validateModelRevision(
	modelId: string,
	input: {
		sourceLanguage: string;
		targetLanguage: string;
		architecture: string;
		modelFormatVersion: string;
		gemmPrecision: GemmPrecision;
		revision: string;
		files: readonly ModelFileEntry[];
	},
): Result<void> {
	const manifest = buildRevisionManifest({
		id: modelId,
		sourceLanguage: input.sourceLanguage,
		targetLanguage: input.targetLanguage,
		architecture: input.architecture,
		modelFormatVersion: input.modelFormatVersion,
		gemmPrecision: input.gemmPrecision,
		files: input.files.map((file) => ({ role: file.role, sha256: file.sha256 })),
	});
	const expectedRevision = sha256HexOfJson(manifest);

	if (expectedRevision !== input.revision) {
		return fail(`Model '${modelId}' revision does not match its identity manifest.`);
	}

	return passed();
}

function validateModelFile(
	modelId: string,
	value: unknown,
	mozillaSourceHost: string,
): Result<ModelFileEntry> {
	if (!isRecord(value)) {
		return fail(`Model '${modelId}' file must be an object.`);
	}

	const fileId = value['id'];
	if (!isNonEmptyString(fileId)) {
		return fail(`Model '${modelId}' file id must be a non-empty string.`);
	}

	const role = value['role'];
	if (!isOneOf(role, MODEL_FILE_ROLES)) {
		return fail(`Model '${modelId}' file '${fileId}' has an unsupported role.`);
	}

	const sizeBytes = value['sizeBytes'];
	if (!isPositiveSafeInteger(sizeBytes)) {
		return fail(`Model '${modelId}' file '${fileId}' sizeBytes must be a positive safe integer.`);
	}

	const sha256 = value['sha256'];
	if (!isSha256Hex(sha256)) {
		return fail(
			`Model '${modelId}' file '${fileId}' sha256 must be a lowercase SHA-256 hex string.`,
		);
	}

	const provenance = value['provenance'];
	const recordId = isRecord(provenance) ? provenance['recordId'] : undefined;
	if (!isNonEmptyString(recordId)) {
		return fail(
			`Model '${modelId}' file '${fileId}' provenance.recordId must be a non-empty string.`,
		);
	}

	const lastModified = isRecord(provenance) ? provenance['lastModified'] : undefined;
	if (!isPositiveSafeInteger(lastModified)) {
		return fail(
			`Model '${modelId}' file '${fileId}' provenance.lastModified must be a positive safe integer.`,
		);
	}

	if (!Array.isArray(value['sources']) || value['sources'].length === 0) {
		return fail(`Model '${modelId}' file '${fileId}' must have at least one source.`);
	}

	const seenProviders = new Set<string>();
	const validatedSources: DownloadSource[] = [];

	for (const source of value['sources']) {
		const sourceResult = validateDownloadSource(modelId, fileId, source, mozillaSourceHost);
		if (!sourceResult.success) {
			return sourceResult;
		}

		const validatedSource = sourceResult.data;
		if (seenProviders.has(validatedSource.provider)) {
			return fail(
				`Model '${modelId}' file '${fileId}' has duplicate source provider '${validatedSource.provider}'.`,
			);
		}
		seenProviders.add(validatedSource.provider);

		validatedSources.push(validatedSource);
	}

	const mozillaIndex = validatedSources.findIndex((source) => source.provider === 'mozilla');
	const mirrorIndex = validatedSources.findIndex((source) => source.provider === 'glyphlet-mirror');

	if (mirrorIndex !== -1 && mozillaIndex > mirrorIndex) {
		return fail(
			`Model '${modelId}' file '${fileId}' sources must list the official Mozilla source first.`,
		);
	}

	return createSuccessResult({
		id: fileId,
		role,
		sizeBytes,
		sha256,
		sources: validatedSources,
		provenance: { recordId, lastModified },
	});
}

function validateDownloadSource(
	modelId: string,
	fileId: string,
	value: unknown,
	mozillaSourceHost: string,
): Result<DownloadSource> {
	if (!isRecord(value)) {
		return fail(`Model '${modelId}' file '${fileId}' source must be an object.`);
	}

	const provider = value['provider'];
	if (!isOneOf(provider, DOWNLOAD_SOURCE_PROVIDERS)) {
		return fail(`Model '${modelId}' file '${fileId}' source has an unsupported provider.`);
	}

	const urlValue = value['url'];
	if (!isNonEmptyString(urlValue)) {
		return fail(`Model '${modelId}' file '${fileId}' source url must be an HTTPS URL.`);
	}

	const url = parseHttpsUrl(urlValue);
	if (url === undefined) {
		return fail(`Model '${modelId}' file '${fileId}' source url must be an HTTPS URL.`);
	}

	const sizeBytes = value['sizeBytes'];
	if (!isPositiveSafeInteger(sizeBytes)) {
		return fail(
			`Model '${modelId}' file '${fileId}' source sizeBytes must be a positive safe integer.`,
		);
	}

	const sha256 = value['sha256'];
	if (!isSha256Hex(sha256)) {
		return fail(
			`Model '${modelId}' file '${fileId}' source sha256 must be a lowercase SHA-256 hex string.`,
		);
	}

	const encoding = value['encoding'];
	if (!isOneOf(encoding, DOWNLOAD_SOURCE_ENCODINGS)) {
		return fail(`Model '${modelId}' file '${fileId}' source has an unsupported encoding.`);
	}

	if (provider === 'mozilla' && url.host !== mozillaSourceHost) {
		return fail(
			`Model '${modelId}' file '${fileId}' Mozilla source host '${url.host}' does not match ` +
				`the trusted attachment base URL.`,
		);
	}

	if (provider === 'glyphlet-mirror' && !MIRROR_URL_HOST_ALLOWLIST.includes(url.host)) {
		return fail(
			`Model '${modelId}' file '${fileId}' mirror source host '${url.host}' is not allowlisted.`,
		);
	}

	return createSuccessResult({
		provider,
		url: urlValue,
		sizeBytes,
		sha256,
		encoding,
	});
}
