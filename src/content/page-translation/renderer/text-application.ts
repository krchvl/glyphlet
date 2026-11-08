import { isMeaningfulText } from '../dom-discovery';
import type { SegmentTextRange, TranslationSegment } from '../segmenter';
import type {
	RenderOutcome,
	RenderRejectionReason,
	RestorationResult,
	RestorationStatus,
} from './renderer-types';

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
	readonly expectedValue: string;
};

export type TextNodeTombstone = {
	readonly kind: 'conflicted' | 'discarded';
	readonly segmentIds: ReadonlySet<string>;
};

type MutableTextNodeRecord = {
	node: Text;
	parent: Element;
	originalValue: string;
	spans: TextSpan[];
	expectedValue: string;
};

type TextRecord = MutableTextNodeRecord | TextNodeTombstone;

export type TextApplicationEngine = {
	applyTextSegment: (segment: TranslationSegment, text: string) => RenderOutcome;
	recordConsumedSpan: (segmentId: string, range: SegmentTextRange) => RenderOutcome;
	isTextNodeSourceUnchanged: (range: SegmentTextRange) => boolean;
	undoConsumedSpans: (segmentId: string, nodes: readonly Text[]) => void;
	restoreTextSegment: (segmentId: string) => RestorationResult;
	restoreAllTextSpans: () => RestorationResult;
	discardTextSegment: (segmentId: string) => void;
};

const STATUS_PRECEDENCE: Record<RestorationStatus, number> = {
	'not-applied': 0,
	restored: 1,
	discarded: 2,
	conflicted: 3,
};

export function createTextApplicationEngine(): TextApplicationEngine {
	const records = new Map<Text, TextRecord>();

	function reject(reason: RenderRejectionReason, detail: string): RenderOutcome {
		return { status: 'rejected', reason, detail };
	}

	function worse(current: RestorationStatus, next: RestorationStatus): RestorationStatus {
		return STATUS_PRECEDENCE[next] > STATUS_PRECEDENCE[current] ? next : current;
	}

	function activeRecord(node: Text): MutableTextNodeRecord | undefined {
		const record = records.get(node);
		return record && 'spans' in record ? record : undefined;
	}

	function tombstoneRecord(
		node: Text,
		record: MutableTextNodeRecord,
		kind: TextNodeTombstone['kind'],
		reported: Set<string>,
	): void {
		const segmentIds = new Set(record.spans.map((span) => span.segmentId));
		records.set(node, { kind, segmentIds });

		for (const segmentId of segmentIds) {
			reported.add(segmentId);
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

		const overlapping = record?.spans.find(
			(span) => span.start < range.endOffset && range.startOffset < span.end,
		);

		if (overlapping) {
			return overlapping.segmentId === segmentId
				? reject('already-applied', 'Segment has already been applied to this range.')
				: reject('stale-source', 'Range overlaps a span applied by another segment.');
		}

		return null;
	}

	function addSpan(range: SegmentTextRange, span: TextSpan): void {
		const record = activeRecord(range.node);
		const originalValue = record?.originalValue ?? range.nodeText;
		const spans = [...(record?.spans ?? []), span];
		const expectedValue = assembleValue(originalValue, spans);

		if (record) {
			record.spans = spans;
			record.expectedValue = expectedValue;
		} else {
			records.set(range.node, {
				node: range.node,
				parent: range.parent,
				originalValue,
				spans,
				expectedValue,
			});
		}

		range.node.data = expectedValue;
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
			if (!rangeNodes.has(current)) {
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
			range.node.isConnected && range.node.parentNode === parent && range.node.data === expected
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

			if (remaining.length === 0) {
				records.delete(node);
				node.data = record.originalValue;
			} else {
				record.spans = remaining;
				record.expectedValue = assembleValue(record.originalValue, remaining);
				node.data = record.expectedValue;
			}
		}
	}

	function restoreTextSegment(segmentId: string): RestorationResult {
		const unrestorable = new Set<string>();
		let status: RestorationStatus = 'not-applied';

		for (const record of records.values()) {
			if ('kind' in record) {
				if (record.segmentIds.has(segmentId)) {
					status = worse(status, record.kind);
					for (const id of record.segmentIds) {
						unrestorable.add(id);
					}
				}

				continue;
			}

			if (!record.spans.some((span) => span.segmentId === segmentId)) {
				continue;
			}

			if (!record.node.isConnected) {
				tombstoneRecord(record.node, record, 'discarded', unrestorable);
				status = worse(status, 'discarded');
				continue;
			}

			if (record.node.parentNode !== record.parent || record.node.data !== record.expectedValue) {
				tombstoneRecord(record.node, record, 'conflicted', unrestorable);
				status = worse(status, 'conflicted');
				continue;
			}

			const remaining = record.spans.filter((span) => span.segmentId !== segmentId);

			if (remaining.length === 0) {
				records.delete(record.node);
				record.node.data = record.originalValue;
			} else {
				record.spans = remaining;
				record.expectedValue = assembleValue(record.originalValue, remaining);
				record.node.data = record.expectedValue;
			}

			status = worse(status, 'restored');
		}

		return { status, unrestorableSegmentIds: [...unrestorable] };
	}

	function restoreAllTextSpans(): RestorationResult {
		const unrestorable = new Set<string>();
		let status: RestorationStatus = 'not-applied';

		for (const record of [...records.values()]) {
			if ('kind' in record) {
				for (const id of record.segmentIds) {
					unrestorable.add(id);
				}

				status = worse(status, record.kind);
				continue;
			}

			if (!record.node.isConnected) {
				tombstoneRecord(record.node, record, 'discarded', unrestorable);
				status = worse(status, 'discarded');
				continue;
			}

			if (record.node.parentNode !== record.parent || record.node.data !== record.expectedValue) {
				tombstoneRecord(record.node, record, 'conflicted', unrestorable);
				status = worse(status, 'conflicted');
				continue;
			}

			records.delete(record.node);
			record.node.data = record.originalValue;
			status = worse(status, 'restored');
		}

		return { status, unrestorableSegmentIds: [...unrestorable] };
	}

	function discardTextSegment(segmentId: string): void {
		for (const record of records.values()) {
			if ('kind' in record) {
				continue;
			}

			const remaining = record.spans.filter((span) => span.segmentId !== segmentId);
			if (remaining.length === record.spans.length) {
				continue;
			}

			if (remaining.length === 0) {
				records.delete(record.node);
			} else {
				record.spans = remaining;
				record.expectedValue = assembleValue(record.originalValue, remaining);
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
	};
}
