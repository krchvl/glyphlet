import {
	validateElementPickerCaptureResult,
	validateElementPickerRunResult,
	validateElementRulePreviewResult,
	validateElementRuleListResult,
	validateElementRuleRemoveResult,
	validateElementRuleSaveResult,
	validateElementRuleSitesResult,
	validateElementRuleToggleResult,
	validateUiElementPickerStartResult,
	validateUiElementRulePreviewResult,
	validateUiElementPickerStopResult,
} from './element-rules';
import {
	validatePageControlStateResult,
	validatePageRuntimeControlStateResult,
} from './page-control';
import {
	invalidMessage,
	invalidPayload,
	isBoolean,
	isNullableString,
	isNonEmptyString,
	isNonEmptyStringArray,
	isNonNegativeInteger,
	isNumber,
	isOneOf,
	isRecord,
	isString,
	isTranslationRoute,
	unsupportedProtocolVersion,
	validateProtocolError,
} from './common';
import { createErrorResult, createSuccessResult, isSupportedProtocolVersion } from '../protocol';
import type { ResponseMessage, Result } from '../protocol';
import {
	CATALOG_PAIR_STATUSES,
	DICTIONARY_NAME_MAX_LENGTH,
	DICTIONARY_RULE_TEXT_MAX_LENGTH,
	ENGINE_STATUSES,
	MODEL_STATUSES,
	OPERATION_STATUSES,
	OVERLAY_SOURCES,
	PAGE_TRANSLATION_STATES,
} from '../messages';
import type {
	CatalogLanguagesResult,
	CatalogModelInfoResult,
	CatalogPairStatus,
	CatalogPairStatusesResult,
	DictionaryRuleDeleteResult,
	DictionaryRuleEntry,
	DictionaryRuleListResult,
	DictionaryBuiltinWord,
	DictionaryRuleSaveResult,
	DictionaryBuiltinSetEntry,
	DictionarySetToggleResult,
	DictionaryStateResult,
	UserDictionaryDeleteResult,
	UserDictionaryEntry,
	UserDictionaryListResult,
	EngineCancelTranslationResult,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineLoadModelResult,
	EngineStatusResult,
	EngineTranslateResult,
	EngineUnloadModelResult,
	ModelCancelDownloadResult,
	ModelCancelPairDownloadResult,
	ModelAffectedPair,
	ModelCheckResult,
	ModelDeletePairResult,
	ModelDeleteResult,
	ModelDownloadResult,
	ModelOperationStatusResult,
	PageModelStatus,
	PageStateSnapshot,
	RequestType,
	ResponseData,
	TranslationCancelResult,
	TranslationPageCancelResult,
	TranslationPageDownloadResult,
	TranslationPageCancelDownloadResult,
	TranslationPageDownloadStatusResult,
	TranslationPageHelloResult,
	TranslationPagePrepareResult,
	TranslationPageRestoreResult,
	TranslationPageStartResult,
	TranslationPageStateResult,
	TranslationResolveSourceResult,
	TranslationRestoreResult,
	TranslationResult,
	TranslationStartPageResult,
	TranslationStateQueryResult,
	TranslationStopPageResult,
	UiPageSyncResult,
	UiPageTeardownResult,
	ZstdCloseResult,
	ZstdPushResult,
} from '../messages';
function validateTranslationResult(value: unknown): Result<TranslationResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	// An empty translation is a valid wire result: the page renderer rejects
	// empty outputs fail-closed (page-translation.md §8), so the transport must
	// not mask that path with an INVALID_PAYLOAD error.
	if (typeof value.translatedText !== 'string') {
		return invalidPayload('translatedText must be a string.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a non-empty string.');
	}

	if (!isTranslationRoute(value.route)) {
		return invalidPayload('route must contain languages and modelIds string arrays.');
	}

	const result: TranslationResult = {
		translatedText: value.translatedText,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		route: value.route,
	};

	// The overlay fields arrived with the dictionary layer, so a result written by an older
	// background stays valid: they are copied when present and rejected when malformed.
	if (value.dictionaryFingerprint !== undefined) {
		if (!isNonEmptyString(value.dictionaryFingerprint)) {
			return invalidPayload('dictionaryFingerprint must be a non-empty string.');
		}

		result.dictionaryFingerprint = value.dictionaryFingerprint;
	}

	if (value.overlayAppliedCount !== undefined) {
		if (!isNonNegativeInteger(value.overlayAppliedCount)) {
			return invalidPayload('overlayAppliedCount must be a non-negative integer.');
		}

		result.overlayAppliedCount = value.overlayAppliedCount;
	}

	if (value.overlaySource !== undefined) {
		if (!isOneOf(value.overlaySource, OVERLAY_SOURCES)) {
			return invalidPayload(`overlaySource must be one of ${OVERLAY_SOURCES.join(', ')}.`);
		}

		result.overlaySource = value.overlaySource;
	}

	return createSuccessResult(result);
}

function validateTranslationCancelResult(value: unknown): Result<TranslationCancelResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.cancelled)) {
		return invalidPayload('cancelled must be a boolean.');
	}

	return createSuccessResult({ cancelled: value.cancelled });
}

function validateTranslationRestoreResult(value: unknown): Result<TranslationRestoreResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.restored)) {
		return invalidPayload('restored must be a boolean.');
	}

	return createSuccessResult({ restored: value.restored });
}

function validatePageModelStatus(value: unknown): Result<PageModelStatus> {
	if (!isRecord(value)) {
		return invalidPayload('Model status must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isOneOf(value.status, MODEL_STATUSES)) {
		return invalidPayload('status must be a known model status.');
	}

	if (value.operationId !== undefined && !isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	const model: PageModelStatus = { modelId: value.modelId, status: value.status };

	if (value.operationId !== undefined) {
		model.operationId = value.operationId;
	}

	return createSuccessResult(model);
}

function validateMissingModels(value: unknown): Result<PageModelStatus[] | undefined> {
	if (value === undefined) {
		return createSuccessResult(undefined);
	}

	if (!Array.isArray(value)) {
		return invalidPayload('missingModels must be an array.');
	}

	const models: PageModelStatus[] = [];

	for (const item of value) {
		const model = validatePageModelStatus(item);

		if (!model.success) {
			return model;
		}

		models.push(model.data);
	}

	return createSuccessResult(models);
}

export function validatePageStateSnapshot(value: unknown): Result<PageStateSnapshot> {
	if (!isRecord(value)) {
		return invalidPayload('Page state must be an object.');
	}

	if (!isOneOf(value.state, PAGE_TRANSLATION_STATES)) {
		return invalidPayload('state must be a known page translation state.');
	}

	if (!isNullableString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a string or null.');
	}

	if (!isNullableString(value.targetLanguage)) {
		return invalidPayload('targetLanguage must be a string or null.');
	}

	const counts = value.counts;

	if (
		!isRecord(counts) ||
		!isNonNegativeInteger(counts.applied) ||
		!isNonNegativeInteger(counts.failed) ||
		!isNonNegativeInteger(counts.skipped) ||
		!isNonNegativeInteger(counts.deferred)
	) {
		return invalidPayload('counts must contain non-negative integers.');
	}

	const progress = value.progress;
	let checkedProgress: PageStateSnapshot['progress'];

	if (progress !== undefined) {
		if (
			!isRecord(progress) ||
			!isNonNegativeInteger(progress.completed) ||
			!isNonNegativeInteger(progress.total) ||
			!isNonNegativeInteger(progress.percentage) ||
			progress.percentage > 100
		) {
			return invalidPayload(
				'progress must contain completed, total and a percentage between 0 and 100.',
			);
		}

		checkedProgress = {
			completed: progress.completed,
			total: progress.total,
			percentage: progress.percentage,
		};
	}

	if (!isBoolean(value.hasAppliedContent)) {
		return invalidPayload('hasAppliedContent must be a boolean.');
	}

	if (!isBoolean(value.hasRestorationConflicts)) {
		return invalidPayload('hasRestorationConflicts must be a boolean.');
	}

	const snapshot: PageStateSnapshot = {
		state: value.state,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		counts: {
			applied: counts.applied,
			failed: counts.failed,
			skipped: counts.skipped,
			deferred: counts.deferred,
		},
		...(checkedProgress === undefined ? {} : { progress: checkedProgress }),
		hasAppliedContent: value.hasAppliedContent,
		hasRestorationConflicts: value.hasRestorationConflicts,
		error: null,
	};

	if (value.error !== undefined && value.error !== null) {
		const error = value.error;

		if (!isRecord(error) || !isNonEmptyString(error.code)) {
			return invalidPayload('error.code must be a non-empty string.');
		}

		const pageError: PageStateSnapshot['error'] = { code: error.code };

		if (error.details !== undefined) {
			pageError.details = error.details;
		}

		snapshot.error = pageError;
	}

	return createSuccessResult(snapshot);
}

function validateCatalogPairStatusesResult(value: unknown): Result<CatalogPairStatusesResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!Array.isArray(value.statuses)) {
		return invalidPayload('statuses must be an array.');
	}

	const statuses: CatalogPairStatus[] = [];

	for (const item of value.statuses) {
		if (!isRecord(item)) {
			return invalidPayload('Each pair status must be an object.');
		}

		if (
			!isNonEmptyString(item.sourceLanguage) ||
			!isNonEmptyString(item.targetLanguage) ||
			!isBoolean(item.ready) ||
			!isOneOf(item.status, CATALOG_PAIR_STATUSES)
		) {
			return invalidPayload('Each pair status must carry two languages, ready and status flags.');
		}

		const modelIds = item.modelIds;

		if (!isNonEmptyStringArray(modelIds)) {
			return invalidPayload('modelIds must be an array of non-empty strings.');
		}

		const status: CatalogPairStatus = {
			sourceLanguage: item.sourceLanguage,
			targetLanguage: item.targetLanguage,
			ready: item.ready,
			status: item.status,
			modelIds,
		};

		if (item.viaLanguage !== undefined) {
			if (!isNonEmptyString(item.viaLanguage)) {
				return invalidPayload('viaLanguage must be a non-empty string.');
			}

			status.viaLanguage = item.viaLanguage;
		}

		for (const field of ['installedAt', 'installedBytes', 'downloadBytes'] as const) {
			const value = item[field];

			if (value === undefined) {
				continue;
			}

			if (!isNonNegativeInteger(value)) {
				return invalidPayload(`${field} must be a non-negative integer.`);
			}

			status[field] = value;
		}

		statuses.push(status);
	}

	return createSuccessResult({ statuses });
}

function validateDictionaryStateResult(value: unknown): Result<DictionaryStateResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.fingerprint)) {
		return invalidPayload('fingerprint must be a non-empty string.');
	}

	if (!isNonEmptyString(value.builtinDigest)) {
		return invalidPayload('builtinDigest must be a non-empty string.');
	}

	if (!isNonEmptyString(value.mapperId)) {
		return invalidPayload('mapperId must be a non-empty string.');
	}

	if (!isBoolean(value.canMapPartial)) {
		return invalidPayload('canMapPartial must be a boolean.');
	}

	if (!isNonNegativeInteger(value.revision)) {
		return invalidPayload('revision must be a non-negative integer.');
	}

	const { ruleCount, pairCount } = value;

	if (!isNonNegativeInteger(ruleCount)) {
		return invalidPayload('ruleCount must be a non-negative integer.');
	}

	if (!isNonNegativeInteger(pairCount)) {
		return invalidPayload('pairCount must be a non-negative integer.');
	}

	return createSuccessResult({
		fingerprint: value.fingerprint,
		builtinDigest: value.builtinDigest,
		revision: value.revision,
		ruleCount,
		pairCount,
		mapperId: value.mapperId,
		canMapPartial: value.canMapPartial,
	});
}

// One row of the editing surface. The identity the store keys a row by stays in the runtime, so the
// interface only ever sees the text a user reads and types.
function validateDictionaryRuleEntry(value: unknown): Result<DictionaryRuleEntry> {
	if (!isRecord(value)) {
		return invalidPayload('Each rule must be an object.');
	}

	const { id, sourceLanguage, targetLanguage, source, target } = value;

	if (!isNonEmptyString(id)) {
		return invalidPayload('Each rule must carry an id.');
	}

	if (!isNonEmptyString(sourceLanguage) || !isNonEmptyString(targetLanguage)) {
		return invalidPayload('Each rule must carry the pair it applies to.');
	}

	if (!isNonEmptyString(source) || !isNonEmptyString(target)) {
		return invalidPayload('Each rule must carry the phrase and its replacement.');
	}

	if (
		source.length > DICTIONARY_RULE_TEXT_MAX_LENGTH ||
		target.length > DICTIONARY_RULE_TEXT_MAX_LENGTH
	) {
		return invalidPayload(
			`Rule text must stay within ${DICTIONARY_RULE_TEXT_MAX_LENGTH} UTF-16 code units.`,
		);
	}

	if (!isBoolean(value.enabled) || !isBoolean(value.overridesBuiltin)) {
		return invalidPayload('Each rule must carry its enabled and override flags.');
	}

	if (!isBoolean(value.suppressed)) {
		return invalidPayload('Each rule must carry its suppressed flag.');
	}

	if (!isNullableString(value.dictionaryId)) {
		return invalidPayload('dictionaryId must be a string or null.');
	}

	return createSuccessResult({
		id,
		sourceLanguage,
		targetLanguage,
		source,
		target,
		enabled: value.enabled,
		suppressed: value.suppressed,
		dictionaryId: value.dictionaryId,
		overridesBuiltin: value.overridesBuiltin,
	});
}

// A shipped dictionary as the interface switches it. The name is what the user reads, so a set
// without one is a row that cannot be labelled and is refused rather than shown as an id.
function validateDictionaryBuiltinSetEntry(value: unknown): Result<DictionaryBuiltinSetEntry> {
	if (!isRecord(value)) {
		return invalidPayload('Each built-in dictionary must be an object.');
	}

	const { id, name, version, sourceLanguage, targetLanguage } = value;

	if (!isNonEmptyString(id) || !isNonEmptyString(name) || !isNonEmptyString(version)) {
		return invalidPayload('Each built-in dictionary must carry an id, a name and a version.');
	}

	if (!isNonEmptyString(sourceLanguage) || !isNonEmptyString(targetLanguage)) {
		return invalidPayload('Each built-in dictionary must carry the pair it applies to.');
	}

	if (!isNonNegativeInteger(value.entryCount) || !isBoolean(value.enabled)) {
		return invalidPayload('Each built-in dictionary must carry its phrase count and its switch.');
	}

	return createSuccessResult({
		id,
		name,
		version,
		sourceLanguage,
		targetLanguage,
		entryCount: value.entryCount,
		enabled: value.enabled,
	});
}

function validateDictionaryBuiltinWord(value: unknown): Result<DictionaryBuiltinWord> {
	if (!isRecord(value)) {
		return invalidPayload('Each built-in word must be an object.');
	}

	if (
		!isNonEmptyString(value.setId) ||
		!isNonEmptyString(value.source) ||
		!isNonEmptyString(value.target)
	) {
		return invalidPayload('Each built-in word must carry its set, source and target.');
	}

	if (value.overriddenBy === null) {
		return createSuccessResult({
			setId: value.setId,
			source: value.source,
			target: value.target,
			overriddenBy: null,
		});
	}

	const rule = validateDictionaryRuleEntry(value.overriddenBy);

	if (!rule.success) {
		return rule;
	}

	return createSuccessResult({
		setId: value.setId,
		source: value.source,
		target: value.target,
		overriddenBy: rule.data,
	});
}

function validateDictionaryRuleListResult(value: unknown): Result<DictionaryRuleListResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!Array.isArray(value.rules) || !Array.isArray(value.sets) || !Array.isArray(value.words)) {
		return invalidPayload('rules, sets and words must be arrays.');
	}

	if (!isNonEmptyStringArray(value.diagnostics)) {
		return invalidPayload('diagnostics must be an array of non-empty strings.');
	}

	const rules: DictionaryRuleEntry[] = [];
	const sets: DictionaryBuiltinSetEntry[] = [];
	const words: DictionaryBuiltinWord[] = [];

	for (const item of value.rules) {
		const rule = validateDictionaryRuleEntry(item);

		if (!rule.success) {
			return rule;
		}

		rules.push(rule.data);
	}

	for (const item of value.sets) {
		const set = validateDictionaryBuiltinSetEntry(item);

		if (!set.success) {
			return set;
		}

		sets.push(set.data);
	}

	for (const item of value.words) {
		const word = validateDictionaryBuiltinWord(item);

		if (!word.success) {
			return word;
		}

		words.push(word.data);
	}

	const state = validateDictionaryStateResult(value.state);

	if (!state.success) {
		return state;
	}

	return createSuccessResult({
		sets,
		words,
		rules,
		diagnostics: value.diagnostics,
		state: state.data,
	});
}

function validateDictionaryRuleSaveResult(value: unknown): Result<DictionaryRuleSaveResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	const rule = validateDictionaryRuleEntry(value.rule);

	if (!rule.success) {
		return rule;
	}

	const state = validateDictionaryStateResult(value.state);

	if (!state.success) {
		return state;
	}

	return createSuccessResult({ rule: rule.data, state: state.data });
}

function validateDictionaryRuleDeleteResult(value: unknown): Result<DictionaryRuleDeleteResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.deleted)) {
		return invalidPayload('deleted must be a boolean.');
	}

	const state = validateDictionaryStateResult(value.state);

	if (!state.success) {
		return state;
	}

	return createSuccessResult({ deleted: value.deleted, state: state.data });
}

function validateDictionarySetToggleResult(value: unknown): Result<DictionarySetToggleResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!Array.isArray(value.sets)) {
		return invalidPayload('sets must be an array.');
	}

	const sets: DictionaryBuiltinSetEntry[] = [];

	for (const item of value.sets) {
		const set = validateDictionaryBuiltinSetEntry(item);

		if (!set.success) {
			return set;
		}

		sets.push(set.data);
	}

	const state = validateDictionaryStateResult(value.state);

	if (!state.success) {
		return state;
	}

	return createSuccessResult({ sets, state: state.data });
}

function validateUserDictionaryEntry(value: unknown): Result<UserDictionaryEntry> {
	if (
		!isRecord(value) ||
		!isNonEmptyString(value.id) ||
		!isNonEmptyString(value.name) ||
		!isNonEmptyString(value.sourceLanguage) ||
		!isNonEmptyString(value.targetLanguage)
	) {
		return invalidPayload('Each dictionary must have an id, a name and a language pair.');
	}

	if (value.name.length > DICTIONARY_NAME_MAX_LENGTH || !isBoolean(value.enabled)) {
		return invalidPayload('Each dictionary must have a valid name and enabled flag.');
	}

	if (!Array.isArray(value.words)) {
		return invalidPayload('Each dictionary must have a words array.');
	}

	const words: UserDictionaryEntry['words'] = [];

	for (const item of value.words) {
		if (
			!isRecord(item) ||
			!isNonEmptyString(item.id) ||
			!isNonEmptyString(item.source) ||
			!isNonEmptyString(item.target) ||
			!isBoolean(item.enabled)
		) {
			return invalidPayload('Each word must have an id, source, target and enabled flag.');
		}

		if (
			item.source.length > DICTIONARY_RULE_TEXT_MAX_LENGTH ||
			item.target.length > DICTIONARY_RULE_TEXT_MAX_LENGTH
		) {
			return invalidPayload(
				`Word text must stay within ${DICTIONARY_RULE_TEXT_MAX_LENGTH} UTF-16 code units.`,
			);
		}

		words.push({
			id: item.id,
			source: item.source,
			target: item.target,
			enabled: item.enabled,
		});
	}

	return createSuccessResult({
		id: value.id,
		name: value.name,
		enabled: value.enabled,
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		words,
	});
}

function validateUserDictionaryListResult(value: unknown): Result<UserDictionaryListResult> {
	if (!isRecord(value) || !Array.isArray(value.dictionaries)) {
		return invalidPayload('dictionaries must be an array.');
	}

	const dictionaries: UserDictionaryEntry[] = [];

	for (const item of value.dictionaries) {
		const dictionary = validateUserDictionaryEntry(item);
		if (!dictionary.success) return dictionary;
		dictionaries.push(dictionary.data);
	}

	const state = validateDictionaryStateResult(value.state);
	if (!state.success) return state;

	return createSuccessResult({ dictionaries, state: state.data });
}

function validateUserDictionaryMutationResult(value: unknown): Result<{
	dictionary: UserDictionaryEntry;
	state: DictionaryStateResult;
}> {
	if (!isRecord(value)) return invalidPayload('Result data must be an object.');

	const dictionary = validateUserDictionaryEntry(value.dictionary);
	if (!dictionary.success) return dictionary;

	const state = validateDictionaryStateResult(value.state);
	if (!state.success) return state;

	return createSuccessResult({ dictionary: dictionary.data, state: state.data });
}

function validateUserDictionaryDeleteResult(value: unknown): Result<UserDictionaryDeleteResult> {
	if (!isRecord(value) || !isBoolean(value.deleted)) {
		return invalidPayload('deleted must be a boolean.');
	}

	const state = validateDictionaryStateResult(value.state);
	if (!state.success) return state;

	return createSuccessResult({ deleted: value.deleted, state: state.data });
}

function validateCatalogModelInfoResult(value: unknown): Result<CatalogModelInfoResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	const id = value.id;
	const revision = value.revision;
	const name = value.name;
	const sourceLanguage = value.sourceLanguage;
	const targetLanguage = value.targetLanguage;
	const architecture = value.architecture;
	const upstreamVersion = value.upstreamVersion;

	if (
		!isNonEmptyString(id) ||
		!isNonEmptyString(revision) ||
		!isNonEmptyString(name) ||
		!isNonEmptyString(sourceLanguage) ||
		!isNonEmptyString(targetLanguage) ||
		!isNonEmptyString(architecture) ||
		!isNonEmptyString(upstreamVersion)
	) {
		return invalidPayload(
			'Model info must carry id, revision, name, both languages, architecture and version.',
		);
	}

	const runtime = value.runtimeCompatibility;

	if (!isRecord(runtime)) {
		return invalidPayload('runtimeCompatibility must be an object.');
	}

	const modelFormatVersion = runtime.modelFormatVersion;
	const gemmPrecision = runtime.gemmPrecision;

	if (!isNonEmptyString(modelFormatVersion) || !isNonEmptyString(gemmPrecision)) {
		return invalidPayload('runtimeCompatibility must carry the format version and precision.');
	}

	if (!Array.isArray(value.files)) {
		return invalidPayload('files must be an array.');
	}

	const files: CatalogModelInfoResult['files'] = [];

	for (const file of value.files) {
		if (!isRecord(file)) {
			return invalidPayload('Each file must be an object.');
		}

		const fileId = file.id;
		const role = file.role;
		const sizeBytes = file.sizeBytes;
		const sha256 = file.sha256;

		if (
			!isNonEmptyString(fileId) ||
			!isNonEmptyString(role) ||
			!isNonNegativeInteger(sizeBytes) ||
			!isNonEmptyString(sha256)
		) {
			return invalidPayload('Each file must carry id, role, sizeBytes and sha256.');
		}

		if (!Array.isArray(file.sources)) {
			return invalidPayload('file.sources must be an array.');
		}

		const sources: CatalogModelInfoResult['files'][number]['sources'] = [];

		for (const source of file.sources) {
			if (!isRecord(source)) {
				return invalidPayload('Each source must be an object.');
			}

			const provider = source.provider;
			const url = source.url;
			const sourceSizeBytes = source.sizeBytes;
			const sourceSha256 = source.sha256;
			const encoding = source.encoding;

			if (
				!isNonEmptyString(provider) ||
				!isNonEmptyString(url) ||
				!isNonNegativeInteger(sourceSizeBytes) ||
				!isNonEmptyString(sourceSha256) ||
				!isNonEmptyString(encoding)
			) {
				return invalidPayload(
					'Each source must carry provider, url, sizeBytes, sha256 and encoding.',
				);
			}

			sources.push({
				provider,
				url,
				sizeBytes: sourceSizeBytes,
				sha256: sourceSha256,
				encoding,
			});
		}

		const provenance = file.provenance;

		if (!isRecord(provenance)) {
			return invalidPayload('file.provenance must be an object.');
		}

		const recordId = provenance.recordId;
		const lastModified = provenance.lastModified;

		if (!isNonEmptyString(recordId) || !isNonNegativeInteger(lastModified)) {
			return invalidPayload('file.provenance must carry recordId and lastModified.');
		}

		files.push({
			id: fileId,
			role,
			sizeBytes,
			sha256,
			sources,
			provenance: { recordId, lastModified },
		});
	}

	if (!isRecord(value.license)) {
		return invalidPayload('license must be an object.');
	}

	const spdxId = value.license.spdxId;
	const licenseUrl = value.license.url;

	if (!isNonEmptyString(spdxId) || !isNonEmptyString(licenseUrl)) {
		return invalidPayload('license must carry spdxId and url.');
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
		files,
		license: { spdxId, url: licenseUrl },
	});
}

function validateCatalogLanguagesResult(value: unknown): Result<CatalogLanguagesResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyStringArray(value.languages)) {
		return invalidPayload('languages must be an array of non-empty strings.');
	}

	if (!Array.isArray(value.pairs)) {
		return invalidPayload('pairs must be an array.');
	}

	const pairs: CatalogLanguagesResult['pairs'] = [];

	for (const pair of value.pairs) {
		if (
			!isRecord(pair) ||
			!isNonEmptyString(pair.sourceLanguage) ||
			!isNonEmptyString(pair.targetLanguage)
		) {
			return invalidPayload('pairs must contain source and target language codes.');
		}

		pairs.push({ sourceLanguage: pair.sourceLanguage, targetLanguage: pair.targetLanguage });
	}

	return createSuccessResult({ languages: value.languages, pairs });
}

function validatePageReason(value: Record<string, unknown>): Result<{ reason?: 'tab-changed' }> {
	if (value.reason !== undefined && value.reason !== 'tab-changed') {
		return invalidPayload('reason must be "tab-changed".');
	}

	const payload: { reason?: 'tab-changed' } = {};

	if (value.reason !== undefined) {
		payload.reason = value.reason;
	}

	return createSuccessResult(payload);
}

function validateTranslationPageStartResult(value: unknown): Result<TranslationPageStartResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.started)) {
		return invalidPayload('started must be a boolean.');
	}

	if (value.tabId !== null && !isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	const reason = validatePageReason(value);

	if (!reason.success) {
		return reason;
	}

	const result: TranslationPageStartResult = { started: value.started, tabId: value.tabId };

	if (reason.data.reason !== undefined) {
		result.reason = reason.data.reason;
	}

	if (value.state !== undefined) {
		const state = validatePageStateSnapshot(value.state);

		if (!state.success) {
			return state;
		}

		result.state = state.data;
	}

	const missingModels = validateMissingModels(value.missingModels);

	if (!missingModels.success) {
		return missingModels;
	}

	if (missingModels.data !== undefined) {
		result.missingModels = missingModels.data;
	}

	return createSuccessResult(result);
}

function validateTranslationPagePrepareResult(
	value: unknown,
): Result<TranslationPagePrepareResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a non-empty string.');
	}

	if (value.tabId !== null && !isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	const result: TranslationPagePrepareResult = {
		sourceLanguage: value.sourceLanguage,
		tabId: value.tabId,
	};

	const missingModels = validateMissingModels(value.missingModels);

	if (!missingModels.success) {
		return missingModels;
	}

	if (missingModels.data !== undefined) {
		result.missingModels = missingModels.data;
	}

	return createSuccessResult(result);
}

function validateTranslationPageStateResult(value: unknown): Result<TranslationPageStateResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (value.tabId !== null && !isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	const result: TranslationPageStateResult = { state: null, tabId: value.tabId };

	if (value.state !== undefined && value.state !== null) {
		const state = validatePageStateSnapshot(value.state);

		if (!state.success) {
			return state;
		}

		result.state = state.data;
	}

	return createSuccessResult(result);
}

function validateTranslationPageCancelResult(value: unknown): Result<TranslationPageCancelResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.stopped)) {
		return invalidPayload('stopped must be a boolean.');
	}

	if (value.tabId !== null && !isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	const reason = validatePageReason(value);

	if (!reason.success) {
		return reason;
	}

	const result: TranslationPageCancelResult = { stopped: value.stopped, tabId: value.tabId };

	if (reason.data.reason !== undefined) {
		result.reason = reason.data.reason;
	}

	return createSuccessResult(result);
}

function validateTranslationPageRestoreResult(
	value: unknown,
): Result<TranslationPageRestoreResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.restored)) {
		return invalidPayload('restored must be a boolean.');
	}

	if (value.tabId !== null && !isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	const reason = validatePageReason(value);

	if (!reason.success) {
		return reason;
	}

	const result: TranslationPageRestoreResult = { restored: value.restored, tabId: value.tabId };

	if (reason.data.reason !== undefined) {
		result.reason = reason.data.reason;
	}

	return createSuccessResult(result);
}

function validateTranslationPageCancelDownloadResult(
	value: unknown,
): Result<TranslationPageCancelDownloadResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.cancelled)) {
		return invalidPayload('cancelled must be a boolean.');
	}

	return createSuccessResult({ cancelled: value.cancelled });
}

function validateTranslationPageDownloadResult(
	value: unknown,
): Result<TranslationPageDownloadResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (value.tabId !== null && !isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	if (!Array.isArray(value.models)) {
		return invalidPayload('models must be an array.');
	}

	const models: TranslationPageDownloadResult['models'] = [];

	for (const item of value.models) {
		if (!isRecord(item) || !isNonEmptyString(item.modelId) || !isNonEmptyString(item.operationId)) {
			return invalidPayload('Each model must carry modelId and operationId.');
		}

		models.push({ modelId: item.modelId, operationId: item.operationId });
	}

	return createSuccessResult({ models, tabId: value.tabId });
}

function validateTranslationPageDownloadStatusResult(
	value: unknown,
): Result<TranslationPageDownloadStatusResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (value.tabId !== null && !isNonNegativeInteger(value.tabId)) {
		return invalidPayload('tabId must be a non-negative integer.');
	}

	if (!Array.isArray(value.operations)) {
		return invalidPayload('operations must be an array.');
	}

	const operations: TranslationPageDownloadStatusResult['operations'] = [];

	for (const item of value.operations) {
		if (
			!isRecord(item) ||
			!isNonEmptyString(item.modelId) ||
			!isNonEmptyString(item.operationId) ||
			!isOneOf(item.status, OPERATION_STATUSES)
		) {
			return invalidPayload('Each operation must carry modelId, operationId and status.');
		}

		const operation: TranslationPageDownloadStatusResult['operations'][number] = {
			modelId: item.modelId,
			operationId: item.operationId,
			status: item.status,
		};

		if (item.error !== undefined) {
			const error = validateProtocolError(item.error);

			if (!error.success) {
				return error;
			}

			operation.error = error.data;
		}

		operations.push(operation);
	}

	return createSuccessResult({ operations, tabId: value.tabId });
}

function validateTranslationPageHelloResult(value: unknown): Result<TranslationPageHelloResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.registered)) {
		return invalidPayload('registered must be a boolean.');
	}

	return createSuccessResult({ registered: value.registered });
}

function validateUiPageSyncResult(value: unknown): Result<UiPageSyncResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonNegativeInteger(value.synced)) {
		return invalidPayload('synced must be a non-negative integer.');
	}

	return createSuccessResult({ synced: value.synced });
}

function validateUiPageTeardownResult(value: unknown): Result<UiPageTeardownResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.disposed)) {
		return invalidPayload('disposed must be a boolean.');
	}

	if (!isOneOf(value.restoration, ['restored', 'partial', 'failed'] as const)) {
		return invalidPayload('restoration must be restored, partial or failed.');
	}

	return createSuccessResult({ disposed: value.disposed, restoration: value.restoration });
}

function validateTranslationResolveSourceResult(
	value: unknown,
): Result<TranslationResolveSourceResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNullableString(value.sourceLanguage)) {
		return invalidPayload('sourceLanguage must be a string or null.');
	}

	return createSuccessResult({ sourceLanguage: value.sourceLanguage });
}

function validateTranslationStartPageResult(value: unknown): Result<TranslationStartPageResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isRecord(value.state)) {
		return invalidPayload('state must be an object.');
	}

	const state = validatePageStateSnapshot(value.state);

	if (!state.success) {
		return state;
	}

	return createSuccessResult({ state: state.data });
}

function validateTranslationStateQueryResult(value: unknown): Result<TranslationStateQueryResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	const state = validatePageStateSnapshot(value.state);

	if (!state.success) {
		return state;
	}

	if (value.sessionId !== undefined && !isNonEmptyString(value.sessionId)) {
		return invalidPayload('sessionId must be a non-empty string.');
	}

	if (
		value.translationGeneration !== undefined &&
		(!Number.isSafeInteger(value.translationGeneration) ||
			!isNonNegativeInteger(value.translationGeneration))
	) {
		return invalidPayload('translationGeneration must be a non-negative safe integer.');
	}

	return createSuccessResult({
		state: state.data,
		...(value.sessionId === undefined ? {} : { sessionId: value.sessionId }),
		...(value.translationGeneration === undefined
			? {}
			: { translationGeneration: value.translationGeneration }),
	});
}

function validateTranslationStopPageResult(value: unknown): Result<TranslationStopPageResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.stopped)) {
		return invalidPayload('stopped must be a boolean.');
	}

	return createSuccessResult({ stopped: value.stopped });
}

function validateModelCheckResult(value: unknown): Result<ModelCheckResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isBoolean(value.available)) {
		return invalidPayload('available must be a boolean.');
	}

	if (!isOneOf(value.status, MODEL_STATUSES)) {
		return invalidPayload('status must be a known model status.');
	}

	if (value.operationId !== undefined && !isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	const result: ModelCheckResult = {
		modelId: value.modelId,
		available: value.available,
		status: value.status,
	};

	if (value.operationId !== undefined) {
		result.operationId = value.operationId;
	}

	for (const field of ['installedAt', 'installedBytes', 'downloadBytes'] as const) {
		const raw = value[field];

		if (raw === undefined) {
			continue;
		}

		if (!isNonNegativeInteger(raw)) {
			return invalidPayload(`${field} must be a non-negative integer.`);
		}

		result[field] = raw;
	}

	return createSuccessResult(result);
}

function validateModelDownloadResult(value: unknown): Result<ModelDownloadResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	if (value.status !== 'accepted') {
		return invalidPayload('status must be "accepted".');
	}

	const result: ModelDownloadResult = {
		operationId: value.operationId,
		status: 'accepted',
	};

	return createSuccessResult(result);
}

function validateModelCancelDownloadResult(value: unknown): Result<ModelCancelDownloadResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.cancelled)) {
		return invalidPayload('cancelled must be a boolean.');
	}

	return createSuccessResult({ cancelled: value.cancelled });
}

function validateModelDeleteResult(value: unknown): Result<ModelDeleteResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isBoolean(value.deleted)) {
		return invalidPayload('deleted must be a boolean.');
	}

	return createSuccessResult({
		modelId: value.modelId,
		deleted: value.deleted,
	});
}

function validateModelAffectedPair(value: unknown): Result<ModelAffectedPair> {
	if (!isRecord(value)) {
		return invalidPayload('Affected pair must be an object.');
	}

	if (!isNonEmptyString(value.sourceLanguage)) {
		return invalidPayload('Affected pair sourceLanguage must be a non-empty string.');
	}

	if (!isNonEmptyString(value.targetLanguage)) {
		return invalidPayload('Affected pair targetLanguage must be a non-empty string.');
	}

	if (!isNonEmptyStringArray(value.modelIds)) {
		return invalidPayload('Affected pair modelIds must be an array of non-empty strings.');
	}

	return createSuccessResult({
		sourceLanguage: value.sourceLanguage,
		targetLanguage: value.targetLanguage,
		modelIds: value.modelIds,
	});
}

function validateModelDeletePairResult(value: unknown): Result<ModelDeletePairResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	const deletedModelIds = value.deletedModelIds;
	const keptModelIds = value.keptModelIds;
	const failedModelIds = value.failedModelIds;

	if (
		!isNonEmptyStringArray(deletedModelIds) ||
		!isNonEmptyStringArray(keptModelIds) ||
		!isNonEmptyStringArray(failedModelIds)
	) {
		return invalidPayload('Model id lists must be arrays of non-empty strings.');
	}

	if (!Array.isArray(value.affectedPairs)) {
		return invalidPayload('affectedPairs must be an array.');
	}

	const affectedPairs: ModelAffectedPair[] = [];
	for (const candidate of value.affectedPairs) {
		const pair = validateModelAffectedPair(candidate);
		if (!pair.success) {
			return pair;
		}

		affectedPairs.push(pair.data);
	}

	return createSuccessResult({
		deletedModelIds,
		keptModelIds,
		failedModelIds,
		affectedPairs,
	});
}

function validateModelCancelPairDownloadResult(
	value: unknown,
): Result<ModelCancelPairDownloadResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyStringArray(value.cancelledModelIds)) {
		return invalidPayload('cancelledModelIds must be an array of non-empty strings.');
	}

	return createSuccessResult({ cancelledModelIds: value.cancelledModelIds });
}

function validateModelOperationStatusResult(value: unknown): Result<ModelOperationStatusResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.operationId)) {
		return invalidPayload('operationId must be a non-empty string.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isOneOf(value.status, OPERATION_STATUSES)) {
		return invalidPayload('status must be a known operation status.');
	}

	if (!isNonNegativeInteger(value.downloadedBytes)) {
		return invalidPayload('downloadedBytes must be a non-negative integer.');
	}

	if (value.totalBytes !== undefined && !isNonNegativeInteger(value.totalBytes)) {
		return invalidPayload('totalBytes must be a non-negative integer.');
	}

	const result: ModelOperationStatusResult = {
		operationId: value.operationId,
		modelId: value.modelId,
		status: value.status,
		downloadedBytes: value.downloadedBytes,
	};

	if (value.totalBytes !== undefined) {
		result.totalBytes = value.totalBytes;
	}

	if (value.error !== undefined) {
		const error = validateProtocolError(value.error);

		if (!error.success) {
			return error;
		}

		result.error = error.data;
	}

	return createSuccessResult(result);
}

function validateEngineInitializeResult(value: unknown): Result<EngineInitializeResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.initialized)) {
		return invalidPayload('initialized must be a boolean.');
	}

	if (!isNonEmptyStringArray(value.loadedModelIds)) {
		return invalidPayload('loadedModelIds must be an array of non-empty strings.');
	}

	return createSuccessResult({
		initialized: value.initialized,
		loadedModelIds: value.loadedModelIds,
	});
}

function validateEngineDisposeResult(value: unknown): Result<EngineDisposeResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.disposed)) {
		return invalidPayload('disposed must be a boolean.');
	}

	return createSuccessResult({ disposed: value.disposed });
}

function validateEngineStatusResult(value: unknown): Result<EngineStatusResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isOneOf(value.status, ENGINE_STATUSES)) {
		return invalidPayload('status must be a known engine status.');
	}

	if (!isNonEmptyStringArray(value.loadedModelIds)) {
		return invalidPayload('loadedModelIds must be an array of non-empty strings.');
	}

	return createSuccessResult({
		status: value.status,
		loadedModelIds: value.loadedModelIds,
	});
}

function validateEngineLoadModelResult(value: unknown): Result<EngineLoadModelResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isNonEmptyString(value.modelId)) {
		return invalidPayload('modelId must be a non-empty string.');
	}

	if (!isBoolean(value.reused)) {
		return invalidPayload('reused must be a boolean.');
	}

	return createSuccessResult({ modelId: value.modelId, reused: value.reused });
}

function validateEngineUnloadModelResult(value: unknown): Result<EngineUnloadModelResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.unloaded)) {
		return invalidPayload('unloaded must be a boolean.');
	}

	return createSuccessResult({ unloaded: value.unloaded });
}

function validateEngineTranslateResult(value: unknown): Result<EngineTranslateResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!Array.isArray(value.segments) || !value.segments.every(isTranslatedSegment)) {
		return invalidPayload('segments must contain translated segments with index correlation.');
	}

	return createSuccessResult({ segments: value.segments });
}

function isTranslatedSegment(value: unknown): value is EngineTranslateResult['segments'][number] {
	if (!isRecord(value)) {
		return false;
	}

	if (!isNumber(value.index) || !Number.isSafeInteger(value.index) || value.index < 0) {
		return false;
	}

	if (!isString(value.text)) {
		return false;
	}

	if (!Array.isArray(value.sentences) || !value.sentences.every(isSentenceRangePair)) {
		return false;
	}

	return true;
}

function isSentenceRangePair(value: unknown): boolean {
	if (!isRecord(value)) {
		return false;
	}

	return isSentenceRange(value.source) && isSentenceRange(value.target);
}

function isSentenceRange(value: unknown): value is { begin: number; end: number } {
	if (!isRecord(value)) {
		return false;
	}

	return isNumber(value.begin) && isNumber(value.end);
}

function validateEngineCancelTranslationResult(
	value: unknown,
): Result<EngineCancelTranslationResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.cancelled)) {
		return invalidPayload('cancelled must be a boolean.');
	}

	return createSuccessResult({ cancelled: value.cancelled });
}

function validateZstdCloseResult(value: unknown): Result<ZstdCloseResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!isBoolean(value.closed)) {
		return invalidPayload('closed must be a boolean.');
	}

	return createSuccessResult({ closed: value.closed });
}

function validateZstdPushResult(value: unknown): Result<ZstdPushResult> {
	if (!isRecord(value)) {
		return invalidPayload('Result data must be an object.');
	}

	if (!Array.isArray(value.chunks) || value.chunks.some((chunk) => typeof chunk !== 'string')) {
		return invalidPayload('chunks must be an array of base64 strings.');
	}

	return createSuccessResult({ chunks: value.chunks });
}

const RESPONSE_DATA_VALIDATORS: {
	[T in RequestType]: (value: unknown) => Result<ResponseData<T>>;
} = {
	'translation.start': validateTranslationResult,
	'translation.cancel': validateTranslationCancelResult,
	'translation.text.start': validateTranslationResult,
	'translation.text.cancel': validateTranslationCancelResult,
	'translation.restore': validateTranslationRestoreResult,
	'translation.resolveSource': validateTranslationResolveSourceResult,
	'translation.startPage': validateTranslationStartPageResult,
	'translation.stateQuery': validateTranslationStateQueryResult,
	'translation.stopPage': validateTranslationStopPageResult,
	'translation.page.start': validateTranslationPageStartResult,
	'translation.page.prepare': validateTranslationPagePrepareResult,
	'translation.page.state': validateTranslationPageStateResult,
	'translation.page.cancel': validateTranslationPageCancelResult,
	'translation.page.restore': validateTranslationPageRestoreResult,
	'translation.page.download': validateTranslationPageDownloadResult,
	'translation.page.downloadStatus': validateTranslationPageDownloadStatusResult,
	'translation.page.cancelDownload': validateTranslationPageCancelDownloadResult,
	'translation.page.hello': validateTranslationPageHelloResult,
	'translation.page.frames.sync': validateTranslationPageHelloResult,
	'translation.page.controlState': validatePageControlStateResult,
	'translation.page.control': validatePageControlStateResult,
	'translation.page.runtimeControlState': validatePageRuntimeControlStateResult,
	'translation.page.runtimeControl': validatePageRuntimeControlStateResult,
	'elementRule.list': validateElementRuleListResult,
	'elementRule.sites': validateElementRuleSitesResult,
	'elementRule.save': validateElementRuleSaveResult,
	'elementRule.toggle': validateElementRuleToggleResult,
	'elementRule.remove': validateElementRuleRemoveResult,
	'ui.elementPicker.start': validateUiElementPickerStartResult,
	'ui.elementPicker.stop': validateUiElementPickerStopResult,
	'elementPicker.run': validateElementPickerRunResult,
	'ui.elementRule.preview': validateUiElementRulePreviewResult,
	'elementRule.preview': validateElementRulePreviewResult,
	'elementPicker.capture': validateElementPickerCaptureResult,
	'ui.page.sync': validateUiPageSyncResult,
	'ui.page.teardown': validateUiPageTeardownResult,
	'catalog.languages': validateCatalogLanguagesResult,
	'catalog.pairStatuses': validateCatalogPairStatusesResult,
	'catalog.modelInfo': validateCatalogModelInfoResult,
	'dictionary.state': validateDictionaryStateResult,
	'dictionary.rule.list': validateDictionaryRuleListResult,
	'dictionary.rule.save': validateDictionaryRuleSaveResult,
	'dictionary.rule.delete': validateDictionaryRuleDeleteResult,
	'dictionary.set.toggle': validateDictionarySetToggleResult,
	'dictionary.user.list': validateUserDictionaryListResult,
	'dictionary.user.create': validateUserDictionaryMutationResult,
	'dictionary.user.delete': validateUserDictionaryDeleteResult,
	'dictionary.user.toggle': validateUserDictionaryMutationResult,
	'dictionary.user.word.add': validateUserDictionaryMutationResult,
	'dictionary.user.word.update': validateUserDictionaryMutationResult,
	'dictionary.user.word.delete': validateUserDictionaryMutationResult,
	'model.check': validateModelCheckResult,
	'model.download': validateModelDownloadResult,
	'model.cancelDownload': validateModelCancelDownloadResult,
	'model.delete': validateModelDeleteResult,
	'model.deletePair': validateModelDeletePairResult,
	'model.cancelPairDownload': validateModelCancelPairDownloadResult,
	'model.operation.status': validateModelOperationStatusResult,
	'engine.initialize': validateEngineInitializeResult,
	'engine.dispose': validateEngineDisposeResult,
	'engine.status': validateEngineStatusResult,
	'engine.loadModel': validateEngineLoadModelResult,
	'engine.unloadModel': validateEngineUnloadModelResult,
	'engine.translate': validateEngineTranslateResult,
	'engine.cancelTranslation': validateEngineCancelTranslationResult,
	'zstd.push': validateZstdPushResult,
	'zstd.close': validateZstdCloseResult,
};

export function validateResponseData<T extends RequestType>(
	type: T,
	value: unknown,
): Result<ResponseData<T>> {
	const validator = RESPONSE_DATA_VALIDATORS[type];

	return validator(value);
}

function validateResponseResult(value: unknown): Result<Result<unknown>> {
	if (!isRecord(value)) {
		return invalidPayload('Result must be an object.');
	}

	if (!isBoolean(value.success)) {
		return invalidPayload('success must be a boolean.');
	}

	if (value.success) {
		if (!('data' in value)) {
			return invalidPayload('Successful result must contain data.');
		}

		return createSuccessResult({ success: true, data: value.data });
	}

	const error = validateProtocolError(value.error);

	if (!error.success) {
		return error;
	}

	return createSuccessResult(createErrorResult(error.data));
}

export function validateResponseMessage(value: unknown): Result<ResponseMessage<unknown>> {
	if (!isRecord(value)) {
		return invalidMessage('Message must be an object.');
	}

	if (!isSupportedProtocolVersion(value.protocolVersion)) {
		return unsupportedProtocolVersion();
	}

	if (value.type !== 'response') {
		return invalidMessage('type must be "response".');
	}

	if (!isNonEmptyString(value.requestId)) {
		return invalidMessage('requestId must be a non-empty string.');
	}

	const payload = validateResponseResult(value.payload);

	if (!payload.success) {
		return payload;
	}

	return createSuccessResult({
		protocolVersion: value.protocolVersion,
		type: 'response',
		requestId: value.requestId,
		payload: payload.data,
	});
}
