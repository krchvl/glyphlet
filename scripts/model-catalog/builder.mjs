// Assembles the bundled model catalog from Mozilla Remote Settings file records
// (translations-models-v2). One record describes one file, so a model is built from a
// validated group of records. Pure on purpose: all I/O stays in fetch-model-catalog.mjs.
// The hashing helpers mirror src/models/canonical-json.ts; both implementations must
// produce identical output (cross-checked in builder.test.ts).

import { createHash } from 'node:crypto';

// Bump when the generation policy changes in a way that can alter the output even when
// the upstream snapshot has not; part of catalogDigest.
export const CATALOG_POLICY_VERSION = '1';

// record.version is Mozilla's publication version, not the Bergamot model format, so the
// mapping to runtimeCompatibility.modelFormatVersion stays explicit. Verified basis:
// the pinned v0.6.0 runtime loads upstream 3.0 models of both bundled architectures
// (engine-worker integration suite). Other versions are excluded until verified.
export const MODEL_FORMAT_POLICY = {
	upstreamVersionToModelFormat: {
		'3.0': '3.0',
	},
};

// Verify against the live collection (`fetch-model-catalog.mjs --list`) before generating.
// Architectures verified with the pinned v0.6.0 runtime (both are executed in the
// engine-worker integration suite). Every compatible direction is discovered
// automatically; no fixed language list exists. When a direction offers several accepted
// architectures, one entry per directional pair is kept, preferring base-memory quality.
// Directions offered only in unverified architectures are excluded with a warning until
// verified, exactly like unverified upstream versions.
export const ARCHITECTURE_PREFERENCE = ['base-memory', 'tiny'];

// Roles of the Bergamot worker contract (src/engine/protocol.ts MODEL_FILE_ROLES);
// qualityModel exists upstream but the worker does not accept it.
export const SUPPORTED_MODEL_ROLES = ['model', 'lex', 'vocab', 'srcvocab', 'trgvocab'];
export const SKIPPED_MODEL_ROLES = ['qualityModel'];

export const REQUIRED_ATTACHMENT_MIME_TYPE = 'application/zstd';

// The pinned worker config uses gemm-precision int8shiftAlphaAll, which matches
// *.intgemm.alphas.bin weights; intgemm8 weights need int8shiftAll and fail at load time.
export const GEMM_MODEL_FILENAME_PATTERN = /\.intgemm\.alphas\.bin$/;
export const GEMM_INCOMPATIBLE_FILENAME_PATTERN = /\.intgemm8\.bin$/;

// Remote Settings records carry no license metadata; the value is a policy constant
// grounded in Mozilla's confirmation of MPL-2.0 for the gen 3.x weights (PR #1454).
export const MODEL_LICENSE = {
	spdxId: 'MPL-2.0',
	url: 'https://www.mozilla.org/MPL/2.0/',
};

export class CatalogGenerationError extends Error {
	constructor(message, reasons = []) {
		const details =
			reasons.length > 0 ? `\n${reasons.map((reason) => `  - ${reason}`).join('\n')}` : '';

		super(`${message}${details}`);
		this.name = 'CatalogGenerationError';
		this.reasons = reasons;
	}
}

export function canonicalJson(value) {
	return serializeCanonical(value);
}

// Unicode code unit order so canonical output cannot depend on the locale/ICU environment.
export function compareCodeUnits(left, right) {
	return left < right ? -1 : left > right ? 1 : 0;
}

function serializeCanonical(value) {
	if (Array.isArray(value)) {
		return `[${value.map(serializeCanonical).join(',')}]`;
	}

	if (typeof value === 'object' && value !== null) {
		const entries = Object.entries(value).sort(([left], [right]) => compareCodeUnits(left, right));
		const parts = entries.map(
			([key, entryValue]) => `${JSON.stringify(key)}:${serializeCanonical(entryValue)}`,
		);

		return `{${parts.join(',')}}`;
	}

	return JSON.stringify(value) ?? 'null';
}

export function sha256HexOfJson(value) {
	return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

export function sha256HexOfBytes(bytes) {
	return createHash('sha256').update(bytes).digest('hex');
}

// Tolerant grouping for the --list output: reports every upstream group with its policy
// disposition instead of failing on records the builder would reject.
export function summarizeGroups(records) {
	const groups = new Map();

	for (const record of records) {
		if (!isRecord(record)) {
			continue;
		}

		const key = [
			record.sourceLanguage,
			record.targetLanguage,
			record.architecture,
			record.version,
			record.filter_expression,
		]
			.map((part) => String(part))
			.join('|');

		if (!groups.has(key)) {
			groups.set(key, {
				sourceLanguage: String(record.sourceLanguage),
				targetLanguage: String(record.targetLanguage),
				architecture: String(record.architecture),
				version: String(record.version),
				filterExpression: String(record.filter_expression),
				roles: new Set(),
				disposition: 'ok',
			});
		}

		const group = groups.get(key);
		group.roles.add(String(record.fileType));

		if (record.deleted === true) {
			group.disposition = 'deleted';

			continue;
		}

		const disposition = classifyRecordDisposition(record);

		if (disposition.action === 'error') {
			group.disposition = `error: ${disposition.reason}`;
		} else if (disposition.action === 'skip' && group.disposition === 'ok') {
			group.disposition = `excluded: ${disposition.reason}`;
		}
	}

	return [...groups.values()].map((group) => ({
		...group,
		roles: [...group.roles].sort(),
	}));
}

export function buildModelCatalog({
	records,
	attachmentBaseUrl,
	snapshotTimestamp,
	log = () => {},
}) {
	const attachmentBase = validateAttachmentBaseUrl(attachmentBaseUrl);

	const eligibleRecords = [];
	const exclusionReasons = [];

	for (const record of records) {
		const disposition = classifyRecord(record);

		if (disposition.action === 'skip') {
			exclusionReasons.push(`${describeRecord(record)}: ${disposition.reason}`);
			log(`excluded ${describeRecord(record)}: ${disposition.reason}`);

			continue;
		}

		eligibleRecords.push(record);
	}

	const groups = groupEligibleRecords(eligibleRecords);

	for (const group of groups.values()) {
		validateGroup(group);
	}

	const models = buildSelectedModels(groups, attachmentBase, log);
	models.sort((left, right) => compareCodeUnits(left.id, right.id));

	return assembleCatalog(models, attachmentBase, snapshotTimestamp, exclusionReasons);
}

function classifyRecordDisposition(record) {
	if (record.deleted === true) {
		return { action: 'skip', reason: 'record is a tombstone' };
	}

	const fileType = record.fileType;

	if (SKIPPED_MODEL_ROLES.includes(fileType)) {
		return { action: 'skip', reason: `role '${fileType}' is not supported by the worker contract` };
	}

	if (!SUPPORTED_MODEL_ROLES.includes(fileType)) {
		return { action: 'error', reason: `unknown file type '${fileType}'` };
	}

	if (record.filter_expression === undefined || record.filter_expression === null) {
		return { action: 'skip', reason: 'filter_expression is missing and cannot be evaluated' };
	}

	if (record.filter_expression !== '') {
		return {
			action: 'skip',
			reason: `non-empty filter_expression '${record.filter_expression}' is not supported in the MVP policy`,
		};
	}

	const modelFormat = MODEL_FORMAT_POLICY.upstreamVersionToModelFormat[record.version];

	if (modelFormat === undefined) {
		return {
			action: 'skip',
			reason: `upstream version '${record.version}' is not covered by MODEL_FORMAT_POLICY`,
		};
	}

	return { action: 'use', modelFormat };
}

function classifyRecord(record) {
	if (!isRecord(record)) {
		throw new CatalogGenerationError('Remote Settings record must be an object.');
	}

	const disposition = classifyRecordDisposition(record);

	if (disposition.action === 'error') {
		throw new CatalogGenerationError(`${describeRecord(record)}: ${disposition.reason}`);
	}

	if (disposition.action === 'skip') {
		return disposition;
	}

	for (const field of ['sourceLanguage', 'targetLanguage', 'architecture', 'name']) {
		if (!isNonEmptyString(record[field])) {
			throw new CatalogGenerationError(
				`${describeRecord(record)}: '${field}' must be a non-empty string.`,
			);
		}
	}

	// Per-record Kinto stamp: live records of one model group carry different values, so
	// it is only checked for structural sanity and never copied into the catalog.
	if (typeof record.schema !== 'number' || !Number.isSafeInteger(record.schema)) {
		throw new CatalogGenerationError(`${describeRecord(record)}: 'schema' must be a safe integer.`);
	}

	validateAttachment(record);

	if (!isPositiveSafeInteger(record.last_modified)) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: 'last_modified' must be a positive safe integer.`,
		);
	}

	if (!isPositiveSafeInteger(record.decompressedSize)) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: 'decompressedSize' must be a positive integer.`,
		);
	}

	if (!isSha256Hex(record.decompressedHash)) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: 'decompressedHash' must be a SHA-256 hex string.`,
		);
	}

	return disposition;
}

function validateAttachment(record) {
	const attachment = record.attachment;

	if (!isRecord(attachment)) {
		throw new CatalogGenerationError(`${describeRecord(record)}: 'attachment' must be an object.`);
	}

	if (attachment.mimetype !== REQUIRED_ATTACHMENT_MIME_TYPE) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: attachment mimetype must be '${REQUIRED_ATTACHMENT_MIME_TYPE}'.`,
		);
	}

	if (!isNonEmptyString(attachment.location)) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: attachment.location must be a string.`,
		);
	}

	if (
		attachment.location.includes('://') ||
		attachment.location.startsWith('/') ||
		attachment.location.includes('\\')
	) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: attachment.location must be a relative path (got '${attachment.location}').`,
		);
	}

	if (!isPositiveSafeInteger(attachment.size)) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: attachment.size must be a positive integer.`,
		);
	}

	if (!isSha256Hex(attachment.hash)) {
		throw new CatalogGenerationError(
			`${describeRecord(record)}: attachment.hash must be a SHA-256 hex string.`,
		);
	}
}

function groupEligibleRecords(records) {
	const groups = new Map();

	for (const record of records) {
		// Catalog language codes are canonical lowercase (matching the runtime language
		// policy); upstream records may carry mixed case like 'zh-Hans'.
		const sourceLanguage = record.sourceLanguage.toLowerCase();
		const targetLanguage = record.targetLanguage.toLowerCase();

		const key = [
			sourceLanguage,
			targetLanguage,
			record.architecture,
			record.version,
			record.filter_expression,
		].join('|');

		if (!groups.has(key)) {
			groups.set(key, {
				key,
				sourceLanguage,
				targetLanguage,
				architecture: record.architecture,
				version: record.version,
				filterExpression: record.filter_expression,
				modelFormat: MODEL_FORMAT_POLICY.upstreamVersionToModelFormat[record.version],
				records: [],
			});
		}

		groups.get(key).records.push(record);
	}

	return groups;
}

function validateGroup(group) {
	const seenRoles = new Map();
	const seenFileIds = new Set();

	for (const record of group.records) {
		if (seenRoles.has(record.fileType)) {
			throw new CatalogGenerationError(
				`${describeRecord(record)}: duplicate role '${record.fileType}' in group '${group.key}'.`,
			);
		}
		seenRoles.set(record.fileType, record);

		if (seenFileIds.has(record.name)) {
			throw new CatalogGenerationError(
				`${describeRecord(record)}: duplicate file id '${record.name}' in group '${group.key}'.`,
			);
		}
		seenFileIds.add(record.name);
	}

	validateModelFileSet(group);
	validateModelWeightsFilename(group);
}

function validateModelFileSet(group) {
	const roles = new Set(group.records.map((record) => record.fileType));
	const hasSharedVocab = roles.has('vocab');
	const hasSplitVocab = roles.has('srcvocab') && roles.has('trgvocab');

	if (
		!roles.has('model') ||
		!roles.has('lex') ||
		(!hasSharedVocab && !hasSplitVocab) ||
		(hasSharedVocab && hasSplitVocab)
	) {
		throw new CatalogGenerationError(
			`Group '${group.key}' does not form a complete model: it must contain 'model' and 'lex' ` +
				`plus either 'vocab' or both 'srcvocab' and 'trgvocab' (got: ${[...roles].sort().join(', ')}).`,
		);
	}
}

function validateModelWeightsFilename(group) {
	const modelRecord = group.records.find((record) => record.fileType === 'model');

	if (GEMM_INCOMPATIBLE_FILENAME_PATTERN.test(modelRecord.name)) {
		throw new CatalogGenerationError(
			`Group '${group.key}': '${modelRecord.name}' requires gemm-precision int8shiftAll, which the ` +
				`pinned worker configuration (int8shiftAlphaAll) does not provide.`,
		);
	}

	if (!GEMM_MODEL_FILENAME_PATTERN.test(modelRecord.name)) {
		throw new CatalogGenerationError(
			`Group '${group.key}': model weights '${modelRecord.name}' do not match the supported ` +
				`'*.intgemm.alphas.bin' pattern.`,
		);
	}
}

function buildSelectedModels(groups, attachmentBase, log) {
	const groupsByDirection = new Map();

	for (const group of groups.values()) {
		const direction = `${group.sourceLanguage}-${group.targetLanguage}`;

		if (!groupsByDirection.has(direction)) {
			groupsByDirection.set(direction, []);
		}
		groupsByDirection.get(direction).push(group);
	}

	const models = [];

	// Auto-discovery: every direction with a group that passes all compatibility gates
	// gets an entry. One entry per directional pair, preferring the highest-quality
	// verified architecture.
	for (const [direction, directionGroups] of groupsByDirection) {
		const accepted = directionGroups
			.filter((group) => ARCHITECTURE_PREFERENCE.includes(group.architecture))
			.sort(
				(left, right) =>
					ARCHITECTURE_PREFERENCE.indexOf(left.architecture) -
					ARCHITECTURE_PREFERENCE.indexOf(right.architecture),
			);

		for (const group of directionGroups) {
			if (!ARCHITECTURE_PREFERENCE.includes(group.architecture)) {
				log(
					`excluded ${describeRecord(group.records[0])}: architecture ` +
						`'${group.architecture}' is not verified with the pinned runtime`,
				);
			} else if (group !== accepted[0]) {
				log(
					`skipped ${describeRecord(group.records[0])}: preferring ` +
						`'${accepted[0].architecture}' for '${direction}'`,
				);
			}
		}

		if (accepted.length > 0) {
			models.push(buildModelEntry(accepted[0], attachmentBase));
		}
	}

	return models;
}

function buildModelEntry(group, attachmentBase) {
	const sortedRecords = [...group.records].sort((left, right) =>
		compareCodeUnits(left.fileType, right.fileType),
	);
	const files = sortedRecords.map((record) => buildFileEntry(record, attachmentBase));

	const manifest = {
		id: `${group.sourceLanguage}-${group.targetLanguage}`,
		sourceLanguage: group.sourceLanguage,
		targetLanguage: group.targetLanguage,
		architecture: group.architecture,
		modelFormatVersion: group.modelFormat,
		files: sortedRecords.map((record) => ({
			role: record.fileType,
			sha256: record.decompressedHash,
		})),
	};

	return {
		id: manifest.id,
		revision: sha256HexOfJson(manifest),
		name: buildDisplayName(group.sourceLanguage, group.targetLanguage),
		sourceLanguage: group.sourceLanguage,
		targetLanguage: group.targetLanguage,
		architecture: group.architecture,
		upstreamVersion: group.version,
		runtimeCompatibility: { modelFormatVersion: group.modelFormat },
		files,
		license: { ...MODEL_LICENSE },
	};
}

function buildFileEntry(record, attachmentBase) {
	return {
		id: record.name,
		role: record.fileType,
		sizeBytes: record.decompressedSize,
		sha256: record.decompressedHash,
		sources: [
			{
				provider: 'mozilla',
				url: `${attachmentBase}${record.attachment.location}`,
				sizeBytes: record.attachment.size,
				sha256: record.attachment.hash,
				encoding: 'zstd',
			},
		],
		provenance: { recordId: record.id, lastModified: record.last_modified },
	};
}

function buildDisplayName(sourceLanguage, targetLanguage) {
	try {
		const displayNames = new Intl.DisplayNames(['en'], { type: 'language' });
		const source = displayNames.of(sourceLanguage) ?? sourceLanguage;
		const target = displayNames.of(targetLanguage) ?? targetLanguage;

		return `${source} to ${target}`;
	} catch {
		return `${sourceLanguage} to ${targetLanguage}`;
	}
}

function assembleCatalog(models, attachmentBase, snapshotTimestamp, exclusionReasons) {
	if (!isPositiveSafeInteger(snapshotTimestamp)) {
		throw new CatalogGenerationError('snapshotTimestamp must be a positive safe integer.');
	}

	if (models.length === 0) {
		throw new CatalogGenerationError(
			'No compatible models were discovered; the upstream snapshot may have changed. ' +
				'Check the exclusions against MODEL_FORMAT_POLICY and ARCHITECTURE_PREFERENCE.',
			exclusionReasons,
		);
	}

	const catalog = {
		schemaVersion: 1,
		catalogPolicyVersion: CATALOG_POLICY_VERSION,
		catalogVersion: String(snapshotTimestamp),
		catalogDigest: '',
		provenance: {
			bucket: 'main',
			collection: 'translations-models-v2',
			attachmentBaseUrl: attachmentBase,
		},
		models,
	};

	catalog.catalogDigest = sha256HexOfJson({
		schemaVersion: catalog.schemaVersion,
		catalogPolicyVersion: catalog.catalogPolicyVersion,
		models: catalog.models,
	});

	return catalog;
}

function validateAttachmentBaseUrl(value) {
	if (!isNonEmptyString(value) || !value.startsWith('https://')) {
		throw new CatalogGenerationError('attachmentBaseUrl must be an HTTPS URL.');
	}

	return value.endsWith('/') ? value : `${value}/`;
}

function describeRecord(record) {
	if (!isRecord(record)) {
		return '<non-object record>';
	}

	return `'${record.name ?? record.id ?? '<unnamed>'}'`;
}

function isRecord(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value) {
	return typeof value === 'string' && value.length > 0;
}

function isPositiveSafeInteger(value) {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isSha256Hex(value) {
	return isNonEmptyString(value) && /^[0-9a-f]{64}$/.test(value);
}
