import { isMeaningfulText } from '../dom-discovery';
import { isKeepableNonTokenChild } from './structured-builder';
import type { SegmentTextRange, TranslationSegment } from '../segmenter';
import type {
	RenderOutcome,
	RenderRejectionReason,
	RestorationResult,
	RestorationStatus,
} from './renderer-types';
import { worstRestorationStatus } from './renderer-types';

export type TextSpan = {
	readonly segmentId: string;
	readonly start: number;
	readonly end: number;
	readonly appliedValue: string;
};

export type TextNodeRecord = {
	readonly node: Text;
	readonly parent: Element;
	readonly originalValue: string;
	readonly spans: readonly TextSpan[];
	readonly discardedSpans: readonly TextSpan[];
	readonly expectedValue: string;
};

type MutableTextNodeRecord = {
	node: Text;
	parent: Element;
	document: Document;
	originalValue: string;
	spans: TextSpan[];
	discardedSpans: TextSpan[];
	expectedValue: string;
};

type TextTombstone = {
	nodeRef: WeakRef<Text>;
	kind: 'conflicted' | 'discarded';
	segmentIds: ReadonlySet<string>;
};

export type TextApplicationEngine = {
	applyTextSegment: (segment: TranslationSegment, text: string) => RenderOutcome;
	recordConsumedSpan: (segmentId: string, range: SegmentTextRange) => RenderOutcome;
	isTextNodeSourceUnchanged: (range: SegmentTextRange) => boolean;
	undoConsumedSpans: (segmentId: string, nodes: readonly Text[]) => void;
	restoreTextSegment: (segmentId: string) => RestorationResult;
	restoreAllTextSpans: () => RestorationResult;
	discardTextSegment: (segmentId: string) => void;
	trackedNodeCount: () => number;
	isNodeOwned: (node: Node) => boolean;
	isExpectedTextValue: (node: Text, value: string) => boolean;
};

export type TextApplicationEngineOptions = {
	onDomWrite?: (node: Node) => void;
};

export function createTextApplicationEngine(
	options: TextApplicationEngineOptions = {},
): TextApplicationEngine {
	const records = new Map<Text, MutableTextNodeRecord>();
	const tombstones: TextTombstone[] = [];
	const reportDomWrite = options.onDomWrite ?? (() => {});

	function reject(reason: RenderRejectionReason, detail: string): RenderOutcome {
		return { status: 'rejected', reason, detail };
	}

	function activeRecord(node: Text): MutableTextNodeRecord | undefined {
		return records.get(node);
	}

	function allSpans(record: MutableTextNodeRecord): TextSpan[] {
		return [...record.spans, ...record.discardedSpans];
	}

	function assembleRecord(record: MutableTextNodeRecord): string {
		return assembleValue(record.originalValue, allSpans(record));
	}

	function pruneTombstones(): void {
		for (let index = tombstones.length - 1; index >= 0; index -= 1) {
			const tombstone = tombstones[index];

			if (tombstone && tombstone.nodeRef.deref() === undefined) {
				tombstones.splice(index, 1);
			}
		}
	}

	function tombstoneRecord(
		node: Text,
		record: MutableTextNodeRecord,
		kind: TextTombstone['kind'],
		reported: Set<string>,
	): void {
		const segmentIds = new Set(record.spans.map((span) => span.segmentId));
		records.delete(node);
		tombstones.push({ nodeRef: new WeakRef(node), kind, segmentIds });
		pruneTombstones();

		for (const segmentId of segmentIds) {
			reported.add(segmentId);
		}
	}

	function tombstoneForSegment(segmentId: string): TextTombstone | undefined {
		return tombstones.find((tombstone) => tombstone.segmentIds.has(segmentId));
	}

	function sweepDetachedDiscardedRecords(): void {
		for (const [node, record] of [...records]) {
			if (record.spans.length === 0 && !node.isConnected) {
				records.delete(node);
			}
		}
	}

	function assembleValue(originalValue: string, spans: readonly TextSpan[]): string {
		const sorted = [...spans].sort((a, b) => a.start - b.start);
		let assembled = '';
		let cursor = 0;

		for (const span of sorted) {
			assembled += originalValue.slice(cursor, span.start);
			assembled += span.appliedValue;
			cursor = span.end;
		}

		assembled += originalValue.slice(cursor);
		return assembled;
	}

	function verifyRangeForWrite(segmentId: string, range: SegmentTextRange): RenderOutcome | null {
		if (!range.node.isConnected) {
			return reject('stale-source', 'Text node is detached from the document.');
		}

		const record = activeRecord(range.node);

		if (record) {
			if (range.node.ownerDocument !== record.document) {
				return reject('stale-source', 'Text node left its recorded document.');
			}

			if (range.node.parentNode !== record.parent) {
				return reject('stale-source', 'Text node left its recorded parent.');
			}

			if (range.node.data !== record.expectedValue) {
				return reject('stale-source', 'Text node changed since the last applied translation.');
			}
		} else {
			if (range.node.parentNode !== range.parent) {
				return reject('stale-source', 'Text node left its captured parent.');
			}

			if (range.node.data !== range.nodeText) {
				return reject('stale-source', 'Text node changed since segmentation.');
			}
		}

		const overlapping = record ? allSpans(record).find(overlapsRange(range)) : undefined;

		if (overlapping) {
			return overlapping.segmentId === segmentId
				? reject('already-applied', 'Segment has already been applied to this range.')
				: reject('stale-source', 'Range overlaps a span applied by another segment.');
		}

		return null;
	}

	function overlapsRange(range: SegmentTextRange): (span: TextSpan) => boolean {
		return (span) => span.start < range.endOffset && range.startOffset < span.end;
	}

	function addSpan(range: SegmentTextRange, span: TextSpan): void {
		const record = activeRecord(range.node);
		const originalValue = record?.originalValue ?? range.nodeText;
		const spans = [...(record?.spans ?? []), span];

		if (record) {
			record.spans = spans;
			record.expectedValue = assembleRecord(record);
		} else {
			records.set(range.node, {
				node: range.node,
				parent: range.parent,
				document: range.node.ownerDocument,
				originalValue,
				spans,
				discardedSpans: [],
				expectedValue: assembleValue(originalValue, spans),
			});
		}

		const expected = activeRecord(range.node)?.expectedValue;

		if (expected !== undefined && range.node.data !== expected) {
			range.node.data = expected;
			reportDomWrite(range.node);
		}
	}

	function verifyContiguousRanges(ranges: readonly SegmentTextRange[]): RenderOutcome | null {
		const first = ranges[0];
		const last = ranges[ranges.length - 1];

		if (!first || !last || ranges.length <= 1) {
			return null;
		}

		const rangeNodes = new Set<Node>(ranges.map((range) => range.node));
		let current: Node | null = first.node;

		while (current) {
			if (!rangeNodes.has(current) && !isKeepableNonTokenChild(current as ChildNode)) {
				return reject('noncontiguous-range', 'Unrepresented node between segment text ranges.');
			}

			if (current === last.node) {
				return null;
			}

			current = current.nextSibling;
		}

		return reject('noncontiguous-range', 'Segment text ranges are not adjacent siblings.');
	}

	function applyTextSegment(segment: TranslationSegment, text: string): RenderOutcome {
		const ranges = segment.snapshot.textRanges;

		if (!isMeaningfulText(text)) {
			return reject('empty-output', 'Translation output is empty.');
		}

		const contiguity = verifyContiguousRanges(ranges);
		if (contiguity) {
			return contiguity;
		}

		for (const range of ranges) {
			const outcome = verifyRangeForWrite(segment.segmentId, range);
			if (outcome) {
				return outcome;
			}
		}

		ranges.forEach((range, index) => {
			addSpan(range, {
				segmentId: segment.segmentId,
				start: range.startOffset,
				end: range.endOffset,
				appliedValue: index === 0 ? text : '',
			});
		});

		return { status: 'applied' };
	}

	function recordConsumedSpan(segmentId: string, range: SegmentTextRange): RenderOutcome {
		const outcome = verifyRangeForWrite(segmentId, range);

		if (outcome) {
			return outcome;
		}

		addSpan(range, { segmentId, start: range.startOffset, end: range.endOffset, appliedValue: '' });
		return { status: 'applied' };
	}

	function isTextNodeSourceUnchanged(range: SegmentTextRange): boolean {
		const record = activeRecord(range.node);
		const parent = record?.parent ?? range.parent;
		const expected = record?.expectedValue ?? range.nodeText;

		return (
			range.node.isConnected &&
			(!record || range.node.ownerDocument === record.document) &&
			range.node.parentNode === parent &&
			range.node.data === expected
		);
	}

	function undoConsumedSpans(segmentId: string, nodes: readonly Text[]): void {
		for (const node of nodes) {
			const record = activeRecord(node);

			if (!record) {
				continue;
			}

			const remaining = record.spans.filter((span) => span.segmentId !== segmentId);

			if (remaining.length === record.spans.length) {
				continue;
			}

			record.spans = remaining;
			record.expectedValue = assembleRecord(record);

			if (remaining.length === 0 && record.discardedSpans.length === 0) {
				records.delete(node);
				node.data = record.originalValue;
			} else if (node.data !== record.expectedValue) {
				node.data = record.expectedValue;
			}

			reportDomWrite(node);
		}
	}

	function restoreTextSegment(segmentId: string): RestorationResult {
		const unrestorable = new Set<string>();
		let status: RestorationStatus = 'not-applied';

		sweepDetachedDiscardedRecords();

		const tombstone = tombstoneForSegment(segmentId);

		if (tombstone) {
			status = worstRestorationStatus(status, tombstone.kind);

			for (const id of tombstone.segmentIds) {
				unrestorable.add(id);
			}
		}

		for (const record of [...records.values()]) {
			if (!record.spans.some((span) => span.segmentId === segmentId)) {
				continue;
			}

			if (!record.node.isConnected || record.node.ownerDocument !== record.document) {
				tombstoneRecord(record.node, record, 'discarded', unrestorable);
				status = worstRestorationStatus(status, 'discarded');
				continue;
			}

			if (record.node.parentNode !== record.parent || record.node.data !== record.expectedValue) {
				tombstoneRecord(record.node, record, 'conflicted', unrestorable);
				status = worstRestorationStatus(status, 'conflicted');
				continue;
			}

			const remaining = record.spans.filter((span) => span.segmentId !== segmentId);
			record.spans = remaining;
			record.expectedValue = assembleRecord(record);

			if (remaining.length === 0 && record.discardedSpans.length === 0) {
				records.delete(record.node);
				record.node.data = record.originalValue;
			} else if (record.node.data !== record.expectedValue) {
				record.node.data = record.expectedValue;
			}

			reportDomWrite(record.node);
			status = worstRestorationStatus(status, 'restored');
		}

		return { status, unrestorableSegmentIds: [...unrestorable] };
	}

	function restoreAllTextSpans(): RestorationResult {
		const unrestorable = new Set<string>();
		let status: RestorationStatus = 'not-applied';

		sweepDetachedDiscardedRecords();

		for (const tombstone of tombstones) {
			for (const id of tombstone.segmentIds) {
				unrestorable.add(id);
			}

			status = worstRestorationStatus(status, tombstone.kind);
		}

		for (const record of [...records.values()]) {
			if (record.spans.length === 0) {
				continue;
			}

			if (!record.node.isConnected || record.node.ownerDocument !== record.document) {
				tombstoneRecord(record.node, record, 'discarded', unrestorable);
				status = worstRestorationStatus(status, 'discarded');
				continue;
			}

			if (record.node.parentNode !== record.parent || record.node.data !== record.expectedValue) {
				tombstoneRecord(record.node, record, 'conflicted', unrestorable);
				status = worstRestorationStatus(status, 'conflicted');
				continue;
			}

			record.spans = [];
			record.expectedValue = assembleRecord(record);

			if (record.discardedSpans.length === 0) {
				records.delete(record.node);
				record.node.data = record.originalValue;
			} else if (record.node.data !== record.expectedValue) {
				record.node.data = record.expectedValue;
			}

			reportDomWrite(record.node);
			status = worstRestorationStatus(status, 'restored');
		}

		return { status, unrestorableSegmentIds: [...unrestorable] };
	}

	function discardTextSegment(segmentId: string): void {
		for (const record of records.values()) {
			const own = record.spans.filter((span) => span.segmentId === segmentId);

			if (own.length === 0) {
				continue;
			}

			record.spans = record.spans.filter((span) => span.segmentId !== segmentId);
			record.discardedSpans.push(...own);
			record.expectedValue = assembleRecord(record);
		}

		sweepDetachedDiscardedRecords();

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
	}

	return {
		applyTextSegment,
		recordConsumedSpan,
		isTextNodeSourceUnchanged,
		undoConsumedSpans,
		restoreTextSegment,
		restoreAllTextSpans,
		discardTextSegment,
		trackedNodeCount: () => records.size,
		isNodeOwned: (node) => (records.get(node as Text)?.spans.length ?? 0) > 0,
		isExpectedTextValue: (node, value) => records.get(node)?.expectedValue === value,
	};
}
