import {
	createErrorResult,
	createProtocolError,
	createSuccessResult,
} from '@/shared/messaging/protocol';
import type { Result } from '@/shared/messaging/protocol';

import { normalizeRuleSource } from '../normalize';
import type { OverlayBoundary, OverlayRule, OverlayTargetCase } from '../types';
import { OVERLAY_BOUNDARIES, OVERLAY_SCHEMA_VERSION, OVERLAY_TARGET_CASES } from '../types';

export const BUILTIN_MANIFEST_SCHEMA_VERSION = 1;

// A built-in set ships inside the extension, so it is bounded the same way a request payload is:
// an oversized manifest must not be able to grow the snapshot every translation copies.
export const BUILTIN_ENTRY_LIMIT = 2000;

export const BUILTIN_PROVENANCE = ['glyphlet-authored', 'upstream-reviewed'] as const;

export type BuiltinProvenance = (typeof BUILTIN_PROVENANCE)[number];

// The catalog owns language identity, so a manifest may only name bare canonical tags; a regional
// variant belongs to the catalog resolver, not to a dictionary file (dictionaries.md §3).
const LANGUAGE_CODE_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SET_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

export type BuiltinOverlayEntry = {
	readonly source: string;
	readonly target: string;
	readonly caseSensitive?: boolean;
	readonly boundary?: OverlayBoundary;
	readonly targetCase?: OverlayTargetCase;
	readonly priority?: number;
};

export type BuiltinOverlayManifest = {
	readonly schemaVersion: number;
	readonly id: string;
	readonly version: string;
	readonly name: string;
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
	readonly provenance: BuiltinProvenance;
	readonly license: string;
	readonly entries: readonly BuiltinOverlayEntry[];
};

export function describeManifestId(value: unknown): string {
	if (typeof value === 'object' && value !== null && 'id' in value) {
		const id = (value as { id: unknown }).id;

		if (typeof id === 'string' && id.length > 0) {
			return id;
		}
	}

	return typeof value === 'object' && value !== null && 'name' in value
		? String((value as { name: unknown }).name)
		: 'unnamed set';
}

export function validateBuiltinOverlayManifest(value: unknown): Result<BuiltinOverlayManifest> {
	if (!isRecord(value)) {
		return fail('Builtin overlay manifest must be an object.');
	}

	if (value.schemaVersion !== BUILTIN_MANIFEST_SCHEMA_VERSION) {
		return fail(
			`Builtin overlay manifest schemaVersion must be ${BUILTIN_MANIFEST_SCHEMA_VERSION}.`,
		);
	}

	const id = value.id;
	const version = value.version;
	const name = value.name;
	const license = value.license;
	const sourceLanguage = value.sourceLanguage;
	const targetLanguage = value.targetLanguage;
	const provenance = value.provenance;
	const entries = value.entries;

	if (!isNonEmptyString(id) || !SET_ID_PATTERN.test(id)) {
		return fail('Builtin overlay manifest id must be a lowercase identifier.');
	}

	if (!isNonEmptyString(version) || !isNonEmptyString(name) || !isNonEmptyString(license)) {
		return fail('Builtin overlay manifest must carry version, name and license.');
	}

	if (!isLanguageTag(sourceLanguage) || !isLanguageTag(targetLanguage)) {
		return fail('Builtin overlay manifest languages must be canonical catalog tags.');
	}

	if (sourceLanguage === targetLanguage) {
		return fail('Builtin overlay manifest must translate between two different languages.');
	}

	if (!isOneOf(provenance, BUILTIN_PROVENANCE)) {
		return fail('Builtin overlay manifest provenance is not known.');
	}

	if (!Array.isArray(entries) || entries.length === 0) {
		return fail('Builtin overlay manifest must list at least one entry.');
	}

	if (entries.length > BUILTIN_ENTRY_LIMIT) {
		return fail(`Builtin overlay manifest must stay within ${BUILTIN_ENTRY_LIMIT} entries.`);
	}

	const parsed: BuiltinOverlayEntry[] = [];
	const taken = new Set<string>();

	for (const entry of entries) {
		const result = validateEntry(entry, taken);

		if (!result.success) {
			return result;
		}

		parsed.push(result.data);
	}

	return createSuccessResult({
		schemaVersion: BUILTIN_MANIFEST_SCHEMA_VERSION,
		id,
		version,
		name,
		sourceLanguage,
		targetLanguage,
		provenance,
		license,
		entries: Object.freeze(parsed),
	});
}

// Built-in rules are the same shape the user creates, which is what lets the matcher, the mapper
// and the applier stay unaware of where a rule came from.
export function builtinRulesOf(manifest: BuiltinOverlayManifest): readonly OverlayRule[] {
	return Object.freeze(
		manifest.entries.map((entry, index) =>
			Object.freeze({
				schemaVersion: OVERLAY_SCHEMA_VERSION,
				id: `${manifest.id}:${index}`,
				sourceLanguage: manifest.sourceLanguage,
				targetLanguage: manifest.targetLanguage,
				normalizedSource: normalizeRuleSource(entry.source),
				source: entry.source,
				target: entry.target,
				caseSensitive: entry.caseSensitive ?? false,
				boundary: entry.boundary ?? 'whole_term',
				targetCase: entry.targetCase ?? 'fixed',
				enabled: true,
				origin: 'builtin' as const,
				priority: entry.priority ?? 0,
				createdAt: 0,
				updatedAt: 0,
			}),
		),
	);
}

function validateEntry(value: unknown, taken: Set<string>): Result<BuiltinOverlayEntry> {
	if (!isRecord(value)) {
		return fail('Builtin overlay entry must be an object.');
	}

	const source = value.source;
	const target = value.target;

	if (!isNonEmptyString(source) || !isNonEmptyString(target)) {
		return fail('Builtin overlay entry needs a source and a target.');
	}

	const normalized = normalizeRuleSource(source);

	if (normalized.length === 0) {
		return fail('Builtin overlay entry source must carry content after normalization.');
	}

	const caseSensitive = value.caseSensitive ?? false;
	const boundary = value.boundary ?? 'whole_term';
	const targetCase = value.targetCase ?? 'fixed';
	const priority = value.priority ?? 0;

	if (typeof caseSensitive !== 'boolean') {
		return fail('Builtin overlay entry caseSensitive must be a boolean.');
	}

	if (!isOneOf(boundary, OVERLAY_BOUNDARIES)) {
		return fail('Builtin overlay entry boundary is not known.');
	}

	if (!isOneOf(targetCase, OVERLAY_TARGET_CASES)) {
		return fail('Builtin overlay entry targetCase is not known.');
	}

	if (typeof priority !== 'number' || !Number.isSafeInteger(priority) || priority < 0) {
		return fail('Builtin overlay entry priority must be a non-negative integer.');
	}

	// Two entries that a case-insensitive lookup cannot tell apart would make the outcome depend
	// on file order, so the manifest has to resolve that itself.
	const key = caseSensitive ? normalized : normalized.toLowerCase();

	if (taken.has(key)) {
		return fail(`Builtin overlay entry "${normalized}" is listed twice.`);
	}

	taken.add(key);

	const entry: BuiltinOverlayEntry = {
		source,
		target,
		caseSensitive,
		boundary,
		targetCase,
		priority,
	};

	return createSuccessResult(entry);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isLanguageTag(value: unknown): value is string {
	return isNonEmptyString(value) && LANGUAGE_CODE_PATTERN.test(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
	return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function fail(message: string): Result<never> {
	return createErrorResult(createProtocolError('INVALID_PAYLOAD', message));
}
