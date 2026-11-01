// Assembles the bundled model catalog from Mozilla Remote Settings file records
// (translations-models-v2). One record describes one file, so a model is built from a
// validated group of records. Pure on purpose: all I/O stays in fetch-model-catalog.mjs.
// The hashing helpers mirror src/models/canonical-json.ts; both implementations must
// produce identical output (cross-checked in builder.test.ts).

import { createHash } from 'node:crypto';

// Bump when the generation policy changes in a way that can alter the output even when
// the upstream snapshot has not; part of catalogDigest.
export const CATALOG_POLICY_VERSION = '2';

// Capabilities of the pinned Bergamot build, established by executing real models in the
// engine-worker integration suite (bergamot.md §14). Compatibility of an upstream model
// is decided against this descriptor — never against a list of languages, architectures,
// or publication names. The target rule: Glyphlet includes every Remote Settings model
// that is compatible with the current Bergamot build and the extension's target
// environment; the supported directions, architectures, and versions are the *result* of
// these checks, not a manually maintained set.
//
// Each capability lists what has actually been executed; extending a list requires a
// real integration fixture for the new profile (model format version × weight format ×
// file structure), not an edit alone.
export const ENGINE_COMPATIBILITY = {
	bergamotRelease: 'v0.6.0',
	// Upstream publication versions executed against the pinned runtime.
	verifiedModelFormatVersions: ['3.0', '3.1'],
	// Weight formats by filename, mapped to the Bergamot gemm-precision the model
	// config must use. `verified` marks formats executed against the pinned runtime via
	// an integration fixture; unverified formats are excluded from the catalog until a
	// fixture exists — never banned permanently.
	weightFormats: [
		{
			pattern: /\.intgemm\.alphas\.bin$/,
			gemmPrecision: 'int8shiftAlphaAll',
			verified: true,
		},
		{
			pattern: /\.intgemm8\.bin$/,
			gemmPrecision: 'int8shiftAll',
			// No upstream artifacts use intgemm8 weights today, so the profile has no
			// executable fixture yet.
			verified: false,
		},
	],
	// Quality preference used only to pick one variant per directional pair — it is a
	// selection order, never a compatibility gate.
	architecturePreference: ['base-memory', 'base', 'tiny'],
};

// Glyphlet is a desktop extension, so it interprets Mozilla's publication filters for a
// desktop environment instead of forwarding Firefox's JEXL environment. Only the filter
// shapes observed upstream are recognized; anything else is reported as unknown and
// excluded explicitly rather than silently included or dropped.
export function evaluateFilterExpression(expression) {
	if (expression === '') {
		return 'applicable';
	}

	const osFilter = /^env\.appinfo\.OS\s*(==|!=)\s*'Android'$/.exec(expression);

	if (osFilter !== null) {
		return osFilter[1] === '!=' ? 'applicable' : 'not-applicable';
	}

	return 'unknown';
}

// Roles of the Bergamot worker contract (src/engine/protocol.ts MODEL_FILE_ROLES);
// qualityModel exists upstream but the worker does not accept it.
export const SUPPORTED_MODEL_ROLES = ['model', 'lex', 'vocab', 'srcvocab', 'trgvocab'];
export const SKIPPED_MODEL_ROLES = ['qualityModel'];

export const REQUIRED_ATTACHMENT_MIME_TYPE = 'application/zstd';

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

	const filterDisposition = evaluateFilterExpression(record.filter_expression);

	if (filterDisposition === 'not-applicable') {
		return {
			action: 'skip',
			reason: `publication filter '${record.filter_expression}' does not apply to the desktop extension`,
		};
	}

	if (filterDisposition === 'unknown') {
		return {
			action: 'skip',
			reason: `publication filter '${record.filter_expression}' is not recognized by the desktop publication policy`,
		};
	}

	if (!ENGINE_COMPATIBILITY.verifiedModelFormatVersions.includes(record.version)) {
		return {
			action: 'skip',
			reason:
				`model format version '${record.version}' is not verified with the pinned ` +
				`${ENGINE_COMPATIBILITY.bergamotRelease} runtime`,
		};
	}

	return { action: 'use' };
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
	group.weightFormat = resolveGroupWeightFormat(group);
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

// The weight format decides which Bergamot gemm-precision the model config must use;
// both dimensions come from the engine capability descriptor, not from a name list.
function resolveGroupWeightFormat(group) {
	const modelRecord = group.records.find((record) => record.fileType === 'model');

	for (const format of ENGINE_COMPATIBILITY.weightFormats) {
		if (format.pattern.test(modelRecord.name)) {
			return format;
		}
	}

	throw new CatalogGenerationError(
		`Group '${group.key}': model weights '${modelRecord.name}' do not match any weight format ` +
			`known to the pinned ${ENGINE_COMPATIBILITY.bergamotRelease} runtime.`,
	);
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

	// Auto-discovery: every direction whose groups pass all compatibility gates gets an
	// entry. One entry per directional pair; the architecture preference is a selection
	// order between compatible variants, never a compatibility gate. Within one
	// architecture, the newest verified publication version wins.
	for (const [direction, directionGroups] of groupsByDirection) {
		const compatible = directionGroups.filter((group) => {
			if (group.weightFormat.verified) {
				return true;
			}

			log(
				`excluded ${describeRecord(group.records[0])}: weight format ` +
					`'${group.weightFormat.gemmPrecision}' has no executable fixture for the pinned runtime`,
			);

			return false;
		});

		const preference = ENGINE_COMPATIBILITY.architecturePreference;
		const selected = [...compatible].sort((left, right) => {
			const byArchitecture =
				preference.indexOf(left.architecture) - preference.indexOf(right.architecture);

			if (byArchitecture !== 0) {
				return byArchitecture;
			}

			return compareVersions(right.version, left.version);
		});

		for (const group of compatible) {
			if (group !== selected[0]) {
				log(
					`skipped ${describeRecord(group.records[0])}: keeping ` +
						`'${selected[0].architecture}' v${selected[0].version} for '${direction}'`,
				);
			}
		}

		if (selected.length > 0) {
			models.push(buildModelEntry(selected[0], attachmentBase));
		}
	}

	return models;
}

function compareVersions(left, right) {
	const leftParts = left.split('.').map(Number);
	const rightParts = right.split('.').map(Number);

	for (let i = 0; i < Math.max(leftParts.length, rightParts.length); i++) {
		const difference = (leftParts[i] ?? 0) - (rightParts[i] ?? 0);

		if (difference !== 0) {
			return difference;
		}
	}

	return 0;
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
		modelFormatVersion: group.version,
		gemmPrecision: group.weightFormat.gemmPrecision,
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
		runtimeCompatibility: {
			modelFormatVersion: group.version,
			gemmPrecision: group.weightFormat.gemmPrecision,
		},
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
				'Check the exclusions against ENGINE_COMPATIBILITY and the publication filters.',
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
