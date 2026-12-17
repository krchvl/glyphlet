import { isMeaningfulText } from '../dom-discovery';
import { isExcludedForTranslation, REFERENCE_MARKER_ATTRIBUTE } from '../element-policy';
import type {
	SegmentInlineElementSnapshot,
	SegmentTextRange,
	TranslationSegment,
} from '../segmenter';
import type {
	AppliedTransaction,
	ConsumedSpan,
	RenderOutcome,
	RenderRejectionReason,
	RestorationResult,
	RestorationStatus,
} from './renderer-types';
import { worstRestorationStatus } from './renderer-types';
import type { TextApplicationEngine } from './text-application';

type PlanTextNode = { readonly kind: 'create-text'; readonly node: Text | Comment };

type PlanCreatedElement = { readonly kind: 'create-element'; readonly node: Element };

type PlanKeepNode = { readonly kind: 'keep'; readonly node: ChildNode };

type PlanReuseNode = {
	readonly kind: 'reuse';
	readonly element: Element;
	readonly children: readonly PlanNode[];
};

type PlanNode = PlanTextNode | PlanCreatedElement | PlanKeepNode | PlanReuseNode;

type ParentPlan = {
	readonly parent: Element;
	readonly spanChildren: readonly ChildNode[];
	readonly keptHead: SegmentTextRange | null;
	readonly keptTail: SegmentTextRange | null;
	readonly outsideBefore: readonly ChildNode[];
	readonly outsideAfter: readonly ChildNode[];
	readonly removedChildren: readonly ChildNode[];
	readonly anchor: ChildNode | null;
	readonly appliedChildren: readonly PlanNode[];
	readonly existingRangeIndex: number | null;
};

export type StructuredBuildPlan = {
	readonly segment: TranslationSegment;
	readonly containerPlan: ParentPlan;
	readonly elementPlans: readonly ParentPlan[];
};

type MutableParentRange =
	| { readonly kind: 'intact'; readonly nodes: ChildNode[] }
	| { readonly kind: 'txn'; readonly transaction: AppliedTransaction };

type ParentRecord = {
	readonly parent: Element;
	readonly document: Document;
	ranges: MutableParentRange[];
	transactions: AppliedTransaction[];
};

type ParentTombstone = {
	parentRef: WeakRef<Element>;
	kind: 'conflicted' | 'discarded';
	segmentIds: ReadonlySet<string>;
};

type CommitOp =
	| {
			readonly kind: 'remove';
			readonly node: ChildNode;
			readonly parent: Element;
			readonly nextSibling: Node | null;
	  }
	| { readonly kind: 'insert'; readonly node: ChildNode; readonly parent: Element }
	| { readonly kind: 'text-value'; readonly node: Text; readonly previousValue: string };

export type StructuredBuilder = {
	buildPlan: (
		fragment: DocumentFragment,
		segment: TranslationSegment,
	) =>
		| { readonly ok: true; readonly plan: StructuredBuildPlan }
		| { readonly ok: false; readonly outcome: RenderOutcome };
	commitPlan: (plan: StructuredBuildPlan) => RenderOutcome;
	isSegmentSourceUnchanged: (segment: TranslationSegment) => boolean;
	hasAppliedTransaction: (segmentId: string) => boolean;
	restoreSegmentTransactions: (segmentId: string) => RestorationResult;
	restoreAllTransactions: () => RestorationResult;
	discardSegment: (segmentId: string) => void;
	trackedParentCount: () => number;
	isNodeManaged: (node: Node) => boolean;
	isExpectedChildStructure: (parent: Element) => boolean;
};

export type StructuredBuilderOptions = {
	onDomWrite?: (node: Node) => void;
};

// Children of a segment parent that discovery and the serializer deliberately
// leave out of the token stream: whitespace-only text, comments, excluded
// subtrees (icons, svg) and contentless inline pairs dropped by
// the serializer. They must survive apply verbatim instead of failing the
// segment as untracked.
export function isKeepableNonTokenChild(child: ChildNode): boolean {
	if (child.nodeType === Node.TEXT_NODE) {
		return !isMeaningfulText(child.nodeValue ?? '');
	}

	if (child.nodeType === Node.COMMENT_NODE) {
		return true;
	}

	if (child.nodeType !== Node.ELEMENT_NODE) {
		return false;
	}

	const element = child as Element;

	return isExcludedForTranslation(element) || !isMeaningfulText(element.textContent ?? '');
}

export function createStructuredBuilder(
	textEngine: TextApplicationEngine,
	options: StructuredBuilderOptions = {},
): StructuredBuilder {
	const ledger = new Map<Element, ParentRecord>();
	const tombstones: ParentTombstone[] = [];
	const reportDomWrite = options.onDomWrite ?? (() => {});

	function outcomeOf(reason: RenderRejectionReason, detail: string): RenderOutcome {
		return { status: 'rejected', reason, detail };
	}

	function reject(
		reason: RenderRejectionReason,
		detail: string,
	): { readonly ok: false; readonly outcome: RenderOutcome } {
		return { ok: false, outcome: outcomeOf(reason, detail) };
	}

	function activeRecord(parent: Element): ParentRecord | undefined {
		return ledger.get(parent);
	}

	function tombstoneForParent(parent: Element): ParentTombstone | undefined {
		return tombstones.find((tombstone) => tombstone.parentRef.deref() === parent);
	}

	function pruneTombstones(): void {
		for (let index = tombstones.length - 1; index >= 0; index -= 1) {
			const tombstone = tombstones[index];

			if (tombstone && tombstone.parentRef.deref() === undefined) {
				tombstones.splice(index, 1);
			}
		}
	}

	function isSegmentSourceUnchanged(segment: TranslationSegment): boolean {
		const { container, containerLinkAttributes, textRanges, inlineElements } = segment.snapshot;
		const record = activeRecord(container);

		if (!container.isConnected || (record && container.ownerDocument !== record.document)) {
			return false;
		}

		if (containerLinkAttributes && !linkAttributesMatch(container, containerLinkAttributes)) {
			return false;
		}

		for (const range of textRanges) {
			if (!textEngine.isTextNodeSourceUnchanged(range)) {
				return false;
			}

			if (!ancestorChainMatches(range.parent, range.ancestorChain, container)) {
				return false;
			}
		}

		for (const entry of inlineElements) {
			if (!isInlineElementSourceUnchanged(entry, container)) {
				return false;
			}
		}

		return true;
	}

	function isInlineElementSourceUnchanged(
		entry: SegmentInlineElementSnapshot,
		container: Element,
	): boolean {
		const { element, tagName, linkAttributes, ancestorChain } = entry;
		const expectedParent = ancestorChain[0]?.element ?? container;

		if (!element.isConnected || element.localName !== tagName) {
			return false;
		}

		if (element.parentNode !== expectedParent) {
			return false;
		}

		if (linkAttributes && !linkAttributesMatch(element, linkAttributes)) {
			return false;
		}

		return ancestorChainMatches(expectedParent, ancestorChain.slice(1), container);
	}

	function ancestorChainMatches(
		parent: Element,
		chain: readonly { readonly element: Element }[],
		container: Element,
	): boolean {
		if (parent === container) {
			return chain.length === 0;
		}

		let current: Element = parent;

		for (const expected of chain) {
			const next = current.parentElement;

			if (!next || next !== expected.element) {
				return false;
			}

			current = next;
		}

		return current.parentElement === container;
	}

	function linkAttributesMatch(
		element: Element,
		captured: {
			readonly href: string | null;
			readonly target: string | null;
			readonly rel: string | null;
		},
	): boolean {
		return (
			element.getAttribute('href') === captured.href &&
			element.getAttribute('target') === captured.target &&
			element.getAttribute('rel') === captured.rel
		);
	}

	function buildPlan(
		fragment: DocumentFragment,
		segment: TranslationSegment,
	):
		| { readonly ok: true; readonly plan: StructuredBuildPlan }
		| { readonly ok: false; readonly outcome: RenderOutcome } {
		const { container, textRanges, inlineElements } = segment.snapshot;
		const markerToEntry = new Map(inlineElements.map((entry) => [entry.marker, entry] as const));

		const rangesByParent = new Map<Element, SegmentTextRange[]>();

		for (const range of textRanges) {
			const ranges = rangesByParent.get(range.parent) ?? [];
			ranges.push(range);
			rangesByParent.set(range.parent, ranges);
		}

		for (const entry of inlineElements) {
			const shapeOutcome = verifyInlineElementShape(entry, container, rangesByParent);

			if (shapeOutcome) {
				return { ok: false, outcome: shapeOutcome };
			}
		}

		const span = collectSpanChildren(container, inlineElements, rangesByParent);

		if (!span.ok) {
			return span;
		}

		const boundaries = classifyBoundaries(span.textRanges);

		if (!boundaries.ok) {
			return boundaries;
		}

		const { keptHead, keptTail } = boundaries.value;
		const firstSpanChild = span.children[0];
		const lastSpanChild = span.children[span.children.length - 1];

		if (!firstSpanChild || !lastSpanChild) {
			return reject('invalid-output', 'Structured segment has an empty source span.');
		}

		const removedChildren = span.children.filter(
			(child) => child !== keptHead?.node && child !== keptTail?.node,
		);
		const anchor = keptTail ? keptTail.node : (lastSpanChild.nextSibling ?? null);

		const existingRecord = activeRecord(container);
		let existingRangeIndex: number | null = null;

		if (existingRecord) {
			if (container.ownerDocument !== existingRecord.document) {
				return reject('stale-source', 'Segment container left its recorded document.');
			}

			existingRangeIndex = existingRecord.ranges.findIndex(
				(range) =>
					range.kind === 'intact' &&
					range.nodes.includes(firstSpanChild) &&
					range.nodes.includes(lastSpanChild),
			);

			if (existingRangeIndex < 0) {
				return reject(
					'stale-source',
					'Segment span overlaps an already applied translation of the same container.',
				);
			}
		}

		const appliedChildren = buildAppliedChildren(fragment, markerToEntry, container.ownerDocument);

		if (appliedChildren.length === 0) {
			return reject('invalid-output', 'Sanitized output produced no applicable content.');
		}

		const elementPlans = collectElementPlans(appliedChildren, segment.snapshot, rangesByParent);

		if (!elementPlans.ok) {
			return elementPlans;
		}

		const interleaved = interleaveKeepableChildren(
			span.children,
			span.recreated,
			span.tokenChildren,
			span.markerChildren,
			appliedChildren,
		);

		if (!interleaved.ok) {
			return interleaved;
		}

		return {
			ok: true,
			plan: {
				segment,
				containerPlan: {
					parent: container,
					spanChildren: span.children,
					keptHead,
					keptTail,
					outsideBefore: span.outsideBefore,
					outsideAfter: span.outsideAfter,
					removedChildren,
					anchor,
					appliedChildren: interleaved.nodes,
					existingRangeIndex,
				},
				elementPlans: elementPlans.plans,
			},
		};
	}

	type SpanChildrenResult =
		| {
				readonly ok: true;
				readonly children: ChildNode[];
				readonly recreated: ReadonlySet<Node>;
				readonly tokenChildren: ReadonlySet<Node>;
				readonly markerChildren: ReadonlySet<Node>;
				readonly rangeByNode: ReadonlyMap<Node, SegmentTextRange>;
				readonly outsideBefore: ChildNode[];
				readonly outsideAfter: ChildNode[];
				readonly textRanges: SegmentTextRange[];
		  }
		| { readonly ok: false; readonly outcome: RenderOutcome };

	function collectSpanChildren(
		container: Element,
		inlineElements: readonly SegmentInlineElementSnapshot[],
		rangesByParent: ReadonlyMap<Element, SegmentTextRange[]>,
	): SpanChildrenResult {
		const topLevelElements = new Set<Node>(
			inlineElements
				.filter((entry) => entry.ancestorChain.length === 0)
				.map((entry) => entry.element),
		);
		const rangeByNode = new Map<Node, SegmentTextRange>(
			(rangesByParent.get(container) ?? []).map((range) => [range.node, range]),
		);

		const childList = [...container.childNodes];
		const isTokenChild = (child: Node): boolean =>
			rangeByNode.has(child) || topLevelElements.has(child);

		let firstIndex = -1;
		let lastIndex = -1;

		for (const [index, child] of childList.entries()) {
			if (isTokenChild(child)) {
				if (firstIndex < 0) {
					firstIndex = index;
				}

				lastIndex = index;
			}
		}

		if (firstIndex < 0 || lastIndex < 0) {
			return {
				ok: false,
				outcome: outcomeOf(
					'stale-source',
					'None of the segment source nodes are children of the container anymore.',
				),
			};
		}

		const children: ChildNode[] = [];
		const recreated = new Set<Node>();
		const tokenChildren = new Set<Node>(rangeByNode.keys());
		const textRanges: SegmentTextRange[] = [];

		for (const child of childList.slice(firstIndex, lastIndex + 1)) {
			const textRange = rangeByNode.get(child);

			if (!textRange && !topLevelElements.has(child)) {
				// Whitespace text, comments, <br> and contentless inline pairs are
				// dropped from the token stream but stay in the DOM; they re-enter
				// the applied sequence in place instead of rejecting the segment.
				if (!isKeepableNonTokenChild(child)) {
					return {
						ok: false,
						outcome: outcomeOf(
							'noncontiguous-range',
							'Unrepresented node inside the replaced range.',
						),
					};
				}

				recreated.add(child);
			}

			children.push(child);

			if (textRange) {
				textRanges.push(textRange);
			}
		}

		const outsideBefore = childList.slice(0, firstIndex);
		const outsideAfter = childList.slice(lastIndex + 1);

		return {
			ok: true,
			children,
			recreated,
			tokenChildren,
			markerChildren: topLevelElements,
			rangeByNode,
			outsideBefore,
			outsideAfter,
			textRanges,
		};
	}

	function classifyBoundaries(ranges: readonly SegmentTextRange[]):
		| {
				readonly ok: true;
				readonly value: { keptHead: SegmentTextRange | null; keptTail: SegmentTextRange | null };
		  }
		| { readonly ok: false; readonly outcome: RenderOutcome } {
		const first = ranges[0];
		const last = ranges[ranges.length - 1];

		if (!first || !last) {
			return { ok: true, value: { keptHead: null, keptTail: null } };
		}

		const keptHead = first.startOffset > 0 ? first : null;
		const keptTail = last.endOffset < last.nodeText.length ? last : null;

		if (keptHead && keptTail && keptHead.node === keptTail.node) {
			return {
				ok: false,
				outcome: outcomeOf(
					'unsupported-source-shape',
					'Segment span is strictly inside a single text node.',
				),
			};
		}

		return { ok: true, value: { keptHead, keptTail } };
	}

	function verifyInlineElementShape(
		entry: SegmentInlineElementSnapshot,
		container: Element,
		rangesByParent: ReadonlyMap<Element, SegmentTextRange[]>,
	): RenderOutcome | null {
		const expectedParent = entry.ancestorChain[0]?.element ?? container;

		if (entry.element.parentNode !== expectedParent) {
			return outcomeOf('stale-source', 'Inline element left its captured parent.');
		}

		for (const range of rangesByParent.get(entry.element) ?? []) {
			if (range.startOffset === 0 && range.endOffset === range.nodeText.length) {
				continue;
			}

			// The serializer trims collapsible whitespace at run edges, so a text
			// node inside an inline element can legitimately contribute only its
			// non-whitespace middle; the uncovered head and tail are kept verbatim.
			if (
				!isMeaningfulText(range.nodeText.slice(0, range.startOffset)) &&
				!isMeaningfulText(range.nodeText.slice(range.endOffset))
			) {
				continue;
			}

			return outcomeOf(
				'unsupported-source-shape',
				'Text inside an inline element is only partially covered.',
			);
		}

		return null;
	}

	// Keepable non-token children (whitespace text, comments, excluded subtrees,
	// contentless inline pairs dropped by the serializer) re-enter the applied
	// sequence as the original nodes themselves, placed at their original DOM
	// positions: the commit moves them, never clones or reorders them. Their
	// position is derivable from markers and run edges only; a filler whose
	// neighbors on both sides are plain text nodes cannot be placed back
	// precisely because the serializer merges those nodes into one payload text
	// run, so that source shape is rejected.
	type InterleavedChildrenResult =
		| { readonly ok: true; readonly nodes: PlanNode[] }
		| { readonly ok: false; readonly outcome: RenderOutcome };

	function interleaveKeepableChildren(
		spanChildren: readonly ChildNode[],
		recreated: ReadonlySet<Node>,
		tokenChildren: ReadonlySet<Node>,
		markerChildren: ReadonlySet<Node>,
		applied: readonly PlanNode[],
	): InterleavedChildrenResult {
		// Whitespace-only text tokens do not anchor a filler position: their
		// content is merged into the surrounding payload text piece either way.
		const isToken = (child: ChildNode): boolean =>
			markerChildren.has(child) ||
			(tokenChildren.has(child) && isMeaningfulText(child.nodeValue ?? ''));
		const sequence: PlanNode[] = [...applied];
		const prefix: PlanNode[] = [];
		const suffix: PlanNode[] = [];
		const missingMarkerOutcome = () =>
			outcomeOf('invalid-output', 'Sanitized output is missing an expected marker.');

		for (const [index, child] of spanChildren.entries()) {
			if (!recreated.has(child)) {
				continue;
			}

			let previousToken: ChildNode | null = null;

			for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
				const candidate = spanChildren[cursor];

				if (candidate && isToken(candidate)) {
					previousToken = candidate;
					break;
				}
			}

			let nextToken: ChildNode | null = null;

			for (let cursor = index + 1; cursor < spanChildren.length; cursor += 1) {
				const candidate = spanChildren[cursor];

				if (candidate && isToken(candidate)) {
					nextToken = candidate;
					break;
				}
			}

			if (previousToken === null) {
				prefix.push({ kind: 'keep', node: child });
				continue;
			}

			if (nextToken === null) {
				suffix.push({ kind: 'keep', node: child });
				continue;
			}

			const anchorToken = markerChildren.has(nextToken)
				? nextToken
				: markerChildren.has(previousToken)
					? previousToken
					: null;

			if (anchorToken === null) {
				return {
					ok: false,
					outcome: outcomeOf(
						'unsupported-source-shape',
						'Keepable content sits between two plain text nodes of the same payload run.',
					),
				};
			}

			const markerPosition = sequence.findIndex(
				(node) => node.kind === 'reuse' && node.element === anchorToken,
			);

			if (markerPosition < 0) {
				return { ok: false, outcome: missingMarkerOutcome() };
			}

			if (anchorToken === nextToken) {
				sequence.splice(markerPosition, 0, { kind: 'keep', node: child });
				continue;
			}

			let insertAt = markerPosition + 1;

			while (sequence[insertAt]?.kind === 'keep') {
				insertAt += 1;
			}

			sequence.splice(insertAt, 0, { kind: 'keep', node: child });
		}

		return { ok: true, nodes: [...prefix, ...sequence, ...suffix] };
	}

	function buildAppliedChildren(
		fragment: DocumentFragment,
		markerToEntry: ReadonlyMap<string, SegmentInlineElementSnapshot>,
		document: Document,
	): PlanNode[] {
		function build(parent: ParentNode): PlanNode[] {
			const nodes: PlanNode[] = [];

			for (const child of parent.childNodes) {
				if (child.nodeType === Node.TEXT_NODE) {
					nodes.push({ kind: 'create-text', node: document.createTextNode(child.nodeValue ?? '') });
					continue;
				}

				if (child.nodeType !== Node.ELEMENT_NODE) {
					continue;
				}

				const element = child as Element;
				const marker = element.getAttribute(REFERENCE_MARKER_ATTRIBUTE);
				const entry = marker ? markerToEntry.get(marker) : undefined;

				if (!entry) {
					throw new Error('Sanitized fragment contains an element without a resolvable marker.');
				}

				nodes.push({ kind: 'reuse', element: entry.element, children: build(element) });
			}

			return nodes;
		}

		return build(fragment);
	}

	function collectElementPlans(
		appliedChildren: readonly PlanNode[],
		snapshot: TranslationSegment['snapshot'],
		rangesByParent: ReadonlyMap<Element, SegmentTextRange[]>,
	):
		| { readonly ok: true; readonly plans: ParentPlan[] }
		| { readonly ok: false; readonly outcome: RenderOutcome } {
		const plans: ParentPlan[] = [];

		const visit = (nodes: readonly PlanNode[]): RenderOutcome | null => {
			for (const node of nodes) {
				if (node.kind !== 'reuse') {
					continue;
				}

				const nested = visit(node.children);

				if (nested) {
					return nested;
				}

				const plan = buildElementPlan(node, snapshot, rangesByParent);

				if (!plan.ok) {
					return plan.outcome;
				}

				plans.push(plan.plan);
			}

			return null;
		};

		const failure = visit(appliedChildren);

		if (failure) {
			return { ok: false, outcome: failure };
		}

		return { ok: true, plans };
	}

	function buildElementPlan(
		node: PlanReuseNode,
		snapshot: TranslationSegment['snapshot'],
		rangesByParent: ReadonlyMap<Element, SegmentTextRange[]>,
	):
		| { readonly ok: true; readonly plan: ParentPlan }
		| { readonly ok: false; readonly outcome: RenderOutcome } {
		const parent = node.element;
		const ranges = rangesByParent.get(parent) ?? [];
		const knownInlineChildren = new Set<Node>(
			snapshot.inlineElements
				.filter((entry) => entry.ancestorChain[0]?.element === parent)
				.map((entry) => entry.element),
		);
		const knownTextNodes = new Set<Node>(ranges.map((range) => range.node));
		const childList = [...parent.childNodes];

		let firstKnownIndex = -1;
		let lastKnownIndex = -1;

		for (const [index, child] of childList.entries()) {
			if (knownInlineChildren.has(child) || knownTextNodes.has(child)) {
				if (firstKnownIndex < 0) {
					firstKnownIndex = index;
				}
				lastKnownIndex = index;
			}
		}

		const outsideBefore: ChildNode[] = [];
		const outsideAfter: ChildNode[] = [];

		for (const [index, child] of childList.entries()) {
			if (knownInlineChildren.has(child) || knownTextNodes.has(child)) {
				continue;
			}

			if (!isKeepableNonTokenChild(child)) {
				return {
					ok: false,
					outcome: outcomeOf('stale-source', 'Source element contains untracked child nodes.'),
				};
			}

			if (index < firstKnownIndex || firstKnownIndex < 0) {
				outsideBefore.push(child);
			} else if (index > lastKnownIndex) {
				outsideAfter.push(child);
			} else {
				return {
					ok: false,
					outcome: outcomeOf('stale-source', 'Source element contains untracked child nodes.'),
				};
			}
		}

		const firstRange = ranges[0] ?? null;
		const lastRange = ranges[ranges.length - 1] ?? null;
		const keptHead = firstRange && firstRange.startOffset > 0 ? firstRange : null;
		const keptTail =
			lastRange && lastRange.endOffset < lastRange.nodeText.length ? lastRange : null;
		const removedChildren = childList.filter(
			(child) =>
				!outsideBefore.includes(child) &&
				!outsideAfter.includes(child) &&
				child !== keptHead?.node &&
				child !== keptTail?.node,
		);
		const lastKnownChild = lastKnownIndex >= 0 ? (childList[lastKnownIndex] ?? null) : null;
		const anchor = keptTail ? keptTail.node : (lastKnownChild?.nextSibling ?? null);

		return {
			ok: true,
			plan: {
				parent,
				spanChildren: [...parent.childNodes],
				keptHead,
				keptTail,
				outsideBefore,
				outsideAfter,
				removedChildren,
				anchor,
				appliedChildren: node.children,
				existingRangeIndex: null,
			},
		};
	}

	function commitPlan(plan: StructuredBuildPlan): RenderOutcome {
		const segmentId = plan.segment.segmentId;

		if (hasAppliedTransaction(segmentId)) {
			return outcomeOf('already-applied', 'Segment has already been applied.');
		}

		if (!isSegmentSourceUnchanged(plan.segment)) {
			return outcomeOf('stale-source', 'Source DOM changed since segmentation.');
		}

		for (const elementPlan of plan.elementPlans) {
			const untracked = findUntrackedChild(elementPlan.parent, plan.segment);

			if (untracked) {
				return untracked;
			}
		}

		const consumedRanges = containerConsumedRanges(plan);

		for (const range of consumedRanges) {
			if (!textEngine.isTextNodeSourceUnchanged(range)) {
				return outcomeOf('stale-source', 'Boundary text node changed since segmentation.');
			}
		}

		const journal: CommitOp[] = [];

		try {
			for (const elementPlan of plan.elementPlans) {
				commitParent(elementPlan, journal);
			}

			commitParent(plan.containerPlan, journal);

			for (const range of consumedRanges) {
				const previousValue = range.node.data;
				const outcome = textEngine.recordConsumedSpan(segmentId, range);

				if (outcome.status === 'rejected') {
					throw new Error(`Boundary text node was rejected: ${outcome.detail}`);
				}

				journal.push({ kind: 'text-value', node: range.node, previousValue });
			}
		} catch (error) {
			textEngine.undoConsumedSpans(
				segmentId,
				consumedRanges.map((range) => range.node),
			);
			rollback(journal);
			return outcomeOf('invalid-output', `Commit failed: ${(error as Error).message}`);
		}

		registerTransaction(plan.containerPlan, segmentId);

		for (const elementPlan of plan.elementPlans) {
			registerTransaction(elementPlan, segmentId);
		}

		return { status: 'applied' };
	}

	function containerConsumedRanges(plan: StructuredBuildPlan): SegmentTextRange[] {
		const { keptHead, keptTail } = plan.containerPlan;
		const elementRanges = plan.elementPlans.flatMap((elementPlan) =>
			[elementPlan.keptHead, elementPlan.keptTail].filter(
				(range): range is SegmentTextRange => range !== null,
			),
		);

		return [keptHead, keptTail]
			.filter((range): range is SegmentTextRange => range !== null)
			.concat(elementRanges)
			.filter(
				(range, index, all) =>
					all.findIndex((candidate) => candidate.node === range.node) === index,
			);
	}

	function findUntrackedChild(parent: Element, segment: TranslationSegment): RenderOutcome | null {
		const knownElements = new Set<Node>(
			segment.snapshot.inlineElements
				.filter((entry) => entry.ancestorChain[0]?.element === parent)
				.map((entry) => entry.element),
		);
		const knownTextNodes = new Set<Node>(
			segment.snapshot.textRanges
				.filter((range) => range.parent === parent)
				.map((range) => range.node),
		);

		for (const child of parent.childNodes) {
			if (knownElements.has(child) || knownTextNodes.has(child)) {
				continue;
			}

			if (isKeepableNonTokenChild(child)) {
				continue;
			}

			return outcomeOf('stale-source', 'Source element contains untracked child nodes.');
		}

		return null;
	}

	function commitParent(parentPlan: ParentPlan, journal: CommitOp[]): void {
		const parent = parentPlan.parent;

		for (const child of parentPlan.removedChildren) {
			const nextSibling = child.nextSibling;
			parent.removeChild(child);
			journal.push({ kind: 'remove', node: child, parent, nextSibling });
			reportDomWrite(child);
			reportDomWrite(parent);
		}

		for (const applied of parentPlan.appliedChildren) {
			const node = applied.kind === 'reuse' ? applied.element : applied.node;
			parent.insertBefore(node, parentPlan.anchor);
			journal.push({ kind: 'insert', node, parent });
			reportDomWrite(node);
			reportDomWrite(parent);
		}
	}

	function rollback(journal: readonly CommitOp[]): void {
		for (let index = journal.length - 1; index >= 0; index -= 1) {
			const op = journal[index];

			if (!op) {
				continue;
			}

			try {
				if (op.kind === 'insert') {
					op.parent.removeChild(op.node);
					reportDomWrite(op.node);
					reportDomWrite(op.parent);
				} else if (op.kind === 'remove') {
					op.parent.insertBefore(op.node, op.nextSibling);
					reportDomWrite(op.node);
					reportDomWrite(op.parent);
				} else {
					op.node.data = op.previousValue;
					reportDomWrite(op.node);
				}
			} catch (rollbackError) {
				throw new Error(`Commit rollback failed: ${(rollbackError as Error).message}`);
			}
		}
	}

	function registerTransaction(parentPlan: ParentPlan, segmentId: string): AppliedTransaction {
		const expectedTextValues = new Map<Text | Comment, string>();

		const collectCreatedText = (nodes: readonly PlanNode[]): void => {
			for (const node of nodes) {
				if (node.kind === 'create-text') {
					expectedTextValues.set(node.node, node.node.data);
				} else if (node.kind === 'reuse') {
					collectCreatedText(node.children);
				}
			}
		};

		collectCreatedText(parentPlan.appliedChildren);

		const consumedSpans: ConsumedSpan[] = [parentPlan.keptHead, parentPlan.keptTail]
			.filter((range): range is SegmentTextRange => range !== null)
			.filter(
				(range, index, all) =>
					all.findIndex((candidate) => candidate.node === range.node) === index,
			)
			.map((range) => ({ node: range.node, start: range.startOffset, end: range.endOffset }));

		const transaction: AppliedTransaction = {
			segmentId,
			parent: parentPlan.parent,
			removedChildren: parentPlan.removedChildren,
			appliedChildren: parentPlan.appliedChildren.map((node) =>
				node.kind === 'reuse' ? node.element : node.node,
			),
			expectedTextValues,
			consumedSpans,
		};

		const existing = activeRecord(parentPlan.parent);

		if (existing && parentPlan.existingRangeIndex !== null) {
			existing.transactions.push(transaction);
			splitIntactRange(existing, parentPlan, transaction);
		} else {
			const ranges: MutableParentRange[] = [];
			const prefixNodes = [...parentPlan.outsideBefore];

			if (parentPlan.keptHead && parentPlan.keptHead.node !== parentPlan.keptTail?.node) {
				prefixNodes.push(parentPlan.keptHead.node);
			}

			if (prefixNodes.length > 0) {
				ranges.push({ kind: 'intact', nodes: prefixNodes });
			}

			ranges.push({ kind: 'txn', transaction });

			const suffixNodes = [...parentPlan.outsideAfter];

			if (parentPlan.keptTail) {
				suffixNodes.unshift(parentPlan.keptTail.node);
			}

			if (suffixNodes.length > 0) {
				ranges.push({ kind: 'intact', nodes: suffixNodes });
			}

			ledger.set(parentPlan.parent, {
				parent: parentPlan.parent,
				document: parentPlan.parent.ownerDocument,
				ranges,
				transactions: [transaction],
			});
		}

		return transaction;
	}

	function splitIntactRange(
		record: ParentRecord,
		parentPlan: ParentPlan,
		transaction: AppliedTransaction,
	): void {
		const rangeIndex = record.ranges.findIndex(
			(range) =>
				range.kind === 'intact' && range.nodes.includes(parentPlan.spanChildren[0] as ChildNode),
		);

		const range = record.ranges[rangeIndex];

		if (rangeIndex < 0 || !range || range.kind !== 'intact') {
			throw new Error('Committed span does not lie inside an intact parent range.');
		}

		const before: ChildNode[] = [];
		const after: ChildNode[] = [];
		let seenSpan = false;

		for (const node of range.nodes) {
			if (parentPlan.spanChildren.includes(node)) {
				seenSpan = true;
				continue;
			}

			if (seenSpan) {
				after.push(node);
			} else {
				before.push(node);
			}
		}

		const nextRanges: MutableParentRange[] = [];
		const prefixNodes = [...before, ...(parentPlan.keptHead ? [parentPlan.keptHead.node] : [])];
		const suffixNodes = [...(parentPlan.keptTail ? [parentPlan.keptTail.node] : []), ...after];

		if (prefixNodes.length > 0) {
			nextRanges.push({ kind: 'intact', nodes: prefixNodes });
		}

		nextRanges.push({ kind: 'txn', transaction });

		if (suffixNodes.length > 0) {
			nextRanges.push({ kind: 'intact', nodes: suffixNodes });
		}

		record.ranges.splice(rangeIndex, 1, ...nextRanges);
		mergeLeadingIntactRanges(record);
	}

	function mergeLeadingIntactRanges(record: ParentRecord): void {
		for (let index = 1; index < record.ranges.length; index += 1) {
			const previous = record.ranges[index - 1];
			const current = record.ranges[index];

			if (
				previous &&
				current &&
				previous.kind === 'intact' &&
				current.kind === 'intact' &&
				previous.nodes[previous.nodes.length - 1]?.nextSibling === current.nodes[0]
			) {
				record.ranges.splice(index - 1, 2, {
					kind: 'intact',
					nodes: [...previous.nodes, ...current.nodes],
				});
				index -= 1;
			}
		}
	}

	function hasAppliedTransaction(segmentId: string): boolean {
		if (tombstones.some((tombstone) => tombstone.segmentIds.has(segmentId))) {
			return true;
		}

		return [...ledger.values()].some((record) =>
			record.transactions.some((transaction) => transaction.segmentId === segmentId),
		);
	}

	function restoreSegmentTransactions(segmentId: string): RestorationResult {
		const unrestorable = new Set<string>();
		let status: RestorationStatus = 'not-applied';

		for (const tombstone of tombstones) {
			if (!tombstone.segmentIds.has(segmentId)) {
				continue;
			}

			status = worstRestorationStatus(status, tombstone.kind);

			for (const id of tombstone.segmentIds) {
				unrestorable.add(id);
			}
		}

		for (const record of recordsByDepth()) {
			for (const transaction of [...record.transactions].reverse()) {
				if (transaction.segmentId !== segmentId) {
					continue;
				}

				status = worstRestorationStatus(status, undoTransaction(record, transaction, unrestorable));
			}
		}

		return { status, unrestorableSegmentIds: [...unrestorable] };
	}

	function restoreAllTransactions(): RestorationResult {
		const unrestorable = new Set<string>();
		let status: RestorationStatus = 'not-applied';

		for (const tombstone of tombstones) {
			for (const id of tombstone.segmentIds) {
				unrestorable.add(id);
			}

			status = worstRestorationStatus(status, tombstone.kind);
		}

		for (const record of recordsByDepth()) {
			for (const transaction of [...record.transactions].reverse()) {
				status = worstRestorationStatus(status, undoTransaction(record, transaction, unrestorable));
			}
		}

		return { status, unrestorableSegmentIds: [...unrestorable] };
	}

	function recordsByDepth(): ParentRecord[] {
		return [...ledger.values()].sort((a, b) => elementDepth(b.parent) - elementDepth(a.parent));
	}

	function elementDepth(element: Element): number {
		let depth = 0;
		let current: Element | null = element;

		while (current) {
			depth += 1;
			current = current.parentElement;
		}

		return depth;
	}

	function undoTransaction(
		record: ParentRecord,
		transaction: AppliedTransaction,
		unrestorable: Set<string>,
	): RestorationStatus {
		const tombstone = tombstoneForParent(transaction.parent);

		if (tombstone) {
			for (const id of tombstone.segmentIds) {
				unrestorable.add(id);
			}

			return tombstone.kind;
		}

		if (!transaction.parent.isConnected || transaction.parent.ownerDocument !== record.document) {
			tombstoneRecord(record, 'discarded', unrestorable);
			return 'discarded';
		}

		if (!canonicalChildrenMatch(record)) {
			tombstoneRecord(record, 'conflicted', unrestorable);
			return 'conflicted';
		}

		if (
			transaction.removedChildren.some(
				(child) =>
					child.ownerDocument !== record.document ||
					(child.parentNode !== null && child.parentNode !== transaction.parent),
			)
		) {
			releaseTransaction(record, transaction);
			unrestorable.add(transaction.segmentId);
			return 'conflicted';
		}

		for (const [node, value] of transaction.expectedTextValues) {
			if (node.data !== value) {
				releaseTransaction(record, transaction);
				return 'conflicted';
			}
		}

		const lastApplied = transaction.appliedChildren[transaction.appliedChildren.length - 1] ?? null;
		const reference = lastApplied?.nextSibling ?? null;

		const movedNodes = new Set<Node>(transaction.removedChildren);

		for (const applied of transaction.appliedChildren) {
			if (!movedNodes.has(applied)) {
				transaction.parent.removeChild(applied);
				reportDomWrite(applied);
				reportDomWrite(transaction.parent);
			}
		}

		for (const child of transaction.removedChildren) {
			transaction.parent.insertBefore(child, reference);
			reportDomWrite(child);
			reportDomWrite(transaction.parent);
		}

		replaceTransactionRange(record, transaction);
		record.transactions = record.transactions.filter((entry) => entry !== transaction);

		if (record.transactions.length === 0) {
			ledger.delete(record.parent);
		}

		return 'restored';
	}

	function canonicalChildrenMatch(record: ParentRecord): boolean {
		const currentChildren = [...record.parent.childNodes];
		const expectedChildren: ChildNode[] = [];

		for (const range of record.ranges) {
			if (range.kind === 'intact') {
				expectedChildren.push(...range.nodes);
			} else {
				expectedChildren.push(...range.transaction.appliedChildren);
			}
		}

		if (currentChildren.length !== expectedChildren.length) {
			return false;
		}

		return expectedChildren.every((node, index) => currentChildren[index] === node);
	}

	function tombstoneRecord(
		record: ParentRecord,
		kind: 'conflicted' | 'discarded',
		unrestorable: Set<string>,
	): void {
		const segmentIds = new Set(record.transactions.map((transaction) => transaction.segmentId));
		ledger.delete(record.parent);
		tombstones.push({ parentRef: new WeakRef(record.parent), kind, segmentIds });
		pruneTombstones();

		for (const id of segmentIds) {
			unrestorable.add(id);
		}
	}

	function replaceTransactionRange(record: ParentRecord, transaction: AppliedTransaction): void {
		const rangeIndex = record.ranges.findIndex(
			(range) => range.kind === 'txn' && range.transaction === transaction,
		);

		if (rangeIndex < 0) {
			return;
		}

		const restoredNodes = transaction.removedChildren.filter(
			(child) => child.parentNode === record.parent,
		);

		if (restoredNodes.length > 0) {
			record.ranges.splice(rangeIndex, 1, { kind: 'intact', nodes: restoredNodes });
		} else {
			record.ranges.splice(rangeIndex, 1);
		}

		mergeLeadingIntactRanges(record);
	}

	function releaseTransaction(record: ParentRecord, transaction: AppliedTransaction): void {
		const rangeIndex = record.ranges.findIndex(
			(range) => range.kind === 'txn' && range.transaction === transaction,
		);

		if (rangeIndex >= 0) {
			record.ranges.splice(rangeIndex, 1, {
				kind: 'intact',
				nodes: [...transaction.appliedChildren],
			});
		}

		record.transactions = record.transactions.filter((entry) => entry !== transaction);
		mergeLeadingIntactRanges(record);

		if (record.transactions.length === 0) {
			ledger.delete(record.parent);
		}
	}

	function discardSegment(segmentId: string): void {
		for (let index = tombstones.length - 1; index >= 0; index -= 1) {
			const tombstone = tombstones[index];

			if (!tombstone || !tombstone.segmentIds.has(segmentId)) {
				continue;
			}

			const segmentIds = new Set(tombstone.segmentIds);
			segmentIds.delete(segmentId);

			if (segmentIds.size === 0) {
				tombstones.splice(index, 1);
			} else {
				tombstones[index] = { ...tombstone, segmentIds };
			}
		}

		for (const [parent, entry] of [...ledger]) {
			if (!entry.transactions.some((transaction) => transaction.segmentId === segmentId)) {
				continue;
			}

			for (const transaction of entry.transactions.filter(
				(candidate) => candidate.segmentId === segmentId,
			)) {
				releaseTransaction(entry, transaction);
			}

			entry.transactions = entry.transactions.filter(
				(transaction) => transaction.segmentId !== segmentId,
			);

			if (entry.transactions.length === 0) {
				ledger.delete(parent);
			} else {
				mergeLeadingIntactRanges(entry);
			}
		}
	}

	return {
		buildPlan,
		commitPlan,
		isSegmentSourceUnchanged,
		hasAppliedTransaction,
		restoreSegmentTransactions,
		restoreAllTransactions,
		discardSegment,
		trackedParentCount: () => ledger.size,
		isNodeManaged: (node) =>
			ledger.has(node as Element) ||
			[...ledger.values()].some((record) =>
				record.transactions.some(
					(transaction) =>
						transaction.appliedChildren.includes(node as ChildNode) ||
						transaction.expectedTextValues.has(node as Text),
				),
			),
		isExpectedChildStructure: (parent) => {
			const record = ledger.get(parent);

			return record !== undefined && canonicalChildrenMatch(record);
		},
	};
}
