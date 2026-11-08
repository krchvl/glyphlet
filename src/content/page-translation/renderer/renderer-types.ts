export type SegmentOutput =
	| { readonly format: 'text'; readonly text: string }
	| { readonly format: 'html'; readonly html: string };

export type RenderRejectionReason =
	| 'format-mismatch'
	| 'empty-output'
	| 'already-applied'
	| 'stale-source'
	| 'noncontiguous-range'
	| 'partial-inline-coverage'
	| 'invalid-output';

export type RenderOutcome =
	| { readonly status: 'applied' }
	| {
			readonly status: 'rejected';
			readonly reason: RenderRejectionReason;
			readonly detail: string;
	  };
