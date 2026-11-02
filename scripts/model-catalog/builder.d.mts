// Type surface of the untyped builder.mjs, consumed by builder.test.ts and tooling.

export declare const CATALOG_POLICY_VERSION: string;

export declare const ENGINE_COMPATIBILITY: {
	bergamotRelease: string;
	verifiedModelFormatVersions: string[];
	verifiedWeightFormats: { pattern: RegExp; gemmPrecision: string }[];
	architecturePreference: string[];
};

export declare function evaluateFilterExpression(
	expression: string,
): 'applicable' | 'not-applicable' | 'unknown';

export declare const SUPPORTED_MODEL_ROLES: string[];

export declare const SKIPPED_MODEL_ROLES: string[];

export declare const REQUIRED_ATTACHMENT_MIME_TYPE: string;

export declare const MODEL_LICENSE: { spdxId: string; url: string };

export declare class CatalogGenerationError extends Error {
	constructor(message: string, reasons?: string[]);
	reasons: string[];
}

export declare function canonicalJson(value: unknown): string;

export declare function sha256HexOfJson(value: unknown): string;

export declare function sha256HexOfBytes(bytes: Uint8Array): string;

export declare type CatalogGroupSummary = {
	sourceLanguage: string;
	targetLanguage: string;
	architecture: string;
	version: string;
	filterExpression: string;
	roles: string[];
	disposition: string;
};

export declare function summarizeGroups(records: unknown[]): CatalogGroupSummary[];

export declare type BuildModelCatalogOptions = {
	records: unknown[];
	attachmentBaseUrl: string;
	snapshotTimestamp: number;
	log?: (message: string) => void;
};

export declare function buildModelCatalog(
	options: BuildModelCatalogOptions,
): Record<string, unknown>;
