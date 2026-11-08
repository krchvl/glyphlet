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
	readonly expectedTextValues: ReadonlyMap<Text, string>;
	readonly consumedSpans: readonly ConsumedSpan[];
};

export type RestorationStatus = 'restored' | 'conflicted' | 'discarded' | 'not-applied';

export type RestorationResult = {
	readonly status: RestorationStatus;
	readonly unrestorableSegmentIds: readonly string[];
};
