export type SegmentOutput =
	| { readonly format: 'text'; readonly text: string }
	| { readonly format: 'html'; readonly html: string };

export type RenderRejectionReason =
	| 'format-mismatch'
	| 'empty-output'
	| 'already-applied'
	| 'stale-source'
	| 'noncontiguous-range'
	| 'unsupported-source-shape'
	| 'unstable-markers'
	| 'invalid-output';

export type RenderOutcome =
	| { readonly status: 'applied' }
	| {
			readonly status: 'rejected';
			readonly reason: RenderRejectionReason;
			readonly detail: string;
	  };

export type ConsumedSpan = {
	readonly node: Text;
	readonly start: number;
	readonly end: number;
};

export type AppliedTransaction = {
	readonly segmentId: string;
	readonly parent: Element;
	readonly removedChildren: readonly ChildNode[];
	readonly appliedChildren: readonly ChildNode[];
	readonly expectedTextValues: ReadonlyMap<Text | Comment, string>;
	readonly consumedSpans: readonly ConsumedSpan[];
};

export type RestorationStatus = 'restored' | 'conflicted' | 'discarded' | 'not-applied';

export type RestorationResult = {
	readonly status: RestorationStatus;
	readonly unrestorableSegmentIds: readonly string[];
};

const RESTORATION_STATUS_PRECEDENCE: Record<RestorationStatus, number> = {
	'not-applied': 0,
	restored: 1,
	discarded: 2,
	conflicted: 3,
};

export function worstRestorationStatus(
	current: RestorationStatus,
	next: RestorationStatus,
): RestorationStatus {
	return RESTORATION_STATUS_PRECEDENCE[next] > RESTORATION_STATUS_PRECEDENCE[current]
		? next
		: current;
}
