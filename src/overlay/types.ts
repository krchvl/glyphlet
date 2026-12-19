export const OVERLAY_SCHEMA_VERSION = 1;

export type OverlayOrigin = 'builtin' | 'user';
export type OverlayBoundary = 'whole_term' | 'substring';
export type OverlayTargetCase = 'fixed' | 'match_source';

export const OVERLAY_BOUNDARIES: readonly OverlayBoundary[] = ['whole_term', 'substring'];
export const OVERLAY_TARGET_CASES: readonly OverlayTargetCase[] = ['fixed', 'match_source'];

export type OverlayRule = {
	readonly id: string;
	readonly schemaVersion: number;
	readonly sourceLanguage: string;
	readonly targetLanguage: string;
	readonly normalizedSource: string;
	readonly source: string;
	readonly target: string;
	readonly caseSensitive: boolean;
	readonly boundary: OverlayBoundary;
	readonly targetCase: OverlayTargetCase;
	readonly enabled: boolean;
	readonly origin: OverlayOrigin;
	readonly priority: number;
	readonly createdAt: number;
	readonly updatedAt: number;
};

export type OverlaySnapshot = {
	readonly rules: readonly OverlayRule[];
	readonly keepWords: readonly KeepWord[];
	readonly revision: number;
	readonly fingerprint: string;
	readonly builtinDigest: string;
};

export type KeepWord = {
	readonly id: string;
	readonly word: string;
	readonly normalizedWord: string;
	readonly enabled: boolean;
};

export type OverlayMatch = {
	readonly rule: OverlayRule;
	// UTF-16 code unit indexes into the untranslated source text. Every consumer
	// that needs a range in the translated text receives it from a SpanMapper
	// rather than by reusing these coordinates.
	readonly start: number;
	readonly end: number;
	readonly coversWholeSegment: boolean;
	readonly selected: boolean;
	readonly conflict: OverlayConflict | null;
};

export type OverlayConflict = 'overlapping' | 'same_span';

export type OverlayMatchSet = {
	readonly matches: readonly OverlayMatch[];
	readonly truncated: boolean;
};

export type OverlaySkipReason = 'not_selected' | 'partial_span' | 'ambiguous_span' | 'invalid_span';

export type OverlayDecision = {
	readonly match: OverlayMatch;
	readonly applied: boolean;
	readonly reason: OverlaySkipReason | null;
};

export type OverlayApplication = {
	readonly text: string;
	readonly decisions: readonly OverlayDecision[];
	readonly appliedCount: number;
	readonly skippedCount: number;
	readonly degraded: boolean;
};
