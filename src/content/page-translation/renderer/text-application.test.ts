// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { createSegmenter } from '../segmenter';
import type { TranslationSegment } from '../segmenter';
import { createTestDocument } from '../testing';
import { createTextApplicationEngine } from './text-application';

function segmentSharedTextNode(): {
	doc: Document;
	segments: TranslationSegment[];
} {
	const doc = createTestDocument(
		'<div id="root"><p id="block">One. Two. Three. Four. Five. Six.</p></div>',
	);
	const root = doc.getElementById('root');
	const segments = root ? createSegmenter({ maxSegmentLength: 14 }).segmentRoot(root) : [];

	if (segments.length < 2) {
		throw new Error(`Expected several segments, received ${segments.length}.`);
	}

	return { doc, segments };
}

function requireSegment(segments: TranslationSegment[], index: number): TranslationSegment {
	const segment = segments[index];

	if (!segment) {
		throw new Error(`Expected a segment at index ${index}.`);
	}

	return segment;
}

function textNodeOf(segment: TranslationSegment): Text {
	const range = segment.snapshot.textRanges[0];

	if (!range) {
		throw new Error('Segment has no text ranges.');
	}

	return range.node;
}

function requireRange(segment: TranslationSegment, index = 0) {
	const range = segment.snapshot.textRanges[index];

	if (!range) {
		throw new Error(`Segment has no text range at index ${index}.`);
	}

	return range;
}

function createAppliedSegment(containerHtml: string): {
	doc: Document;
	segment: TranslationSegment;
	node: Text;
	engine: ReturnType<typeof createTextApplicationEngine>;
} {
	const doc = createTestDocument(`<div id="root"><p id="block">${containerHtml}</p></div>`);
	const root = doc.getElementById('root');
	const segments = root ? createSegmenter().segmentRoot(root) : [];
	const segment = requireSegment(segments, 0);
	const engine = createTextApplicationEngine();

	expect(engine.applyTextSegment(segment, 'Перевод')).toEqual({ status: 'applied' });

	return { doc, segment, node: textNodeOf(segment), engine };
}

describe('createTextApplicationEngine', () => {
	it('assembles several translations of one shared Text node', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const original = node.data;

		expect(new Set(segments.map((segment) => textNodeOf(segment))).size).toBe(1);

		segments.forEach((segment, index) => {
			expect(engine.applyTextSegment(segment, `T${index + 1}`)).toEqual({ status: 'applied' });
		});

		expect(node.data).toBe(segments.map((_, index) => `T${index + 1}`).join(''));
		expect(node.data).not.toBe(original);
	});

	it('applies segments of one node in reverse order and restores fully', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const original = node.data;

		for (let index = segments.length - 1; index >= 0; index -= 1) {
			const segment = segments[index] as TranslationSegment;
			expect(engine.applyTextSegment(segment, `T${index + 1}`)).toEqual({ status: 'applied' });
		}

		expect(engine.restoreAllTextSpans()).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(node.data).toBe(original);
	});

	it('applies only some segments and keeps the rest of the original text', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const original = node.data;
		const first = requireSegment(segments, 0);
		const firstRange = requireRange(first);

		expect(engine.applyTextSegment(first, 'ПЕРЕВЕДЕНО')).toEqual({ status: 'applied' });

		expect(node.data).toBe(`ПЕРЕВЕДЕНО${original.slice(firstRange.endOffset)}`);
	});

	it('supports translations longer and shorter than the source range', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const original = node.data;
		const first = requireSegment(segments, 0);
		const second = requireSegment(segments, 1);
		const firstRange = requireRange(first);
		const secondRange = requireRange(second);

		expect(engine.applyTextSegment(first, 'ДЛИННЫЙ ПЕРЕВОД ПЕРВОГО ФРАГМЕНТА')).toEqual({
			status: 'applied',
		});
		expect(engine.applyTextSegment(second, 'к')).toEqual({ status: 'applied' });

		expect(node.data).toBe(
			'ДЛИННЫЙ ПЕРЕВОД ПЕРВОГО ФРАГМЕНТА' +
				original.slice(firstRange.endOffset, secondRange.startOffset) +
				'к' +
				original.slice(secondRange.endOffset),
		);
	});

	it('restores a single segment while other translations remain applied', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const original = node.data;
		const first = segments[0];
		const second = segments[1];

		if (!first || !second) {
			throw new Error('Expected at least two segments.');
		}

		engine.applyTextSegment(first, 'T1');
		engine.applyTextSegment(second, 'T2');

		expect(engine.restoreTextSegment(first.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(node.data).not.toContain('T1');
		expect(node.data).toContain('T2');
		expect(node.data).not.toBe(original);

		expect(engine.restoreTextSegment(second.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(node.data).toBe(original);
	});

	it('propagates a whole-node conflict to all spans sharing the node', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const first = requireSegment(segments, 0);
		const second = requireSegment(segments, 1);

		engine.applyTextSegment(first, 'T1');
		engine.applyTextSegment(second, 'T2');
		const editedValue = `${node.data} (edited by site)`;
		node.data = editedValue;

		expect(engine.restoreTextSegment(first.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [first.segmentId, second.segmentId],
		});
		expect(engine.restoreTextSegment(second.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [first.segmentId, second.segmentId],
		});
		expect(engine.restoreAllTextSpans()).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [first.segmentId, second.segmentId],
		});
		expect(node.data).toBe(editedValue);
	});

	it('rejects a pending segment whose node changed outside its own range', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const first = requireSegment(segments, 0);
		const second = requireSegment(segments, 1);

		engine.applyTextSegment(first, 'T1');
		node.data = `${node.data}tail`;

		expect(engine.applyTextSegment(second, 'T2')).toEqual({
			status: 'rejected',
			reason: 'stale-source',
			detail: 'Text node changed since the last applied translation.',
		});
	});

	it('rejects multi-node segments with an unrepresented node between ranges', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">First part. Second part.</p></div>',
		);
		const paragraph = doc.getElementById('block');
		const view = doc.defaultView;

		if (!paragraph || !view || !(paragraph.firstChild instanceof view.Text)) {
			throw new Error('Expected a paragraph with a text node.');
		}

		const secondNode = paragraph.firstChild.splitText(11);
		const root = doc.getElementById('root');
		const segments = root ? createSegmenter().segmentRoot(root) : [];
		const engine = createTextApplicationEngine();

		expect(segments).toHaveLength(1);
		const segment = requireSegment(segments, 0);
		expect(segment.snapshot.textRanges).toHaveLength(2);

		const stray = doc.createElement('span');
		stray.textContent = 'Stray';
		paragraph.insertBefore(stray, secondNode);

		expect(engine.applyTextSegment(segment, 'Перевод')).toEqual({
			status: 'rejected',
			reason: 'noncontiguous-range',
			detail: 'Unrepresented node between segment text ranges.',
		});
	});

	it('keeps comment nodes between contiguous ranges while applying', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">First part.<!-- framework marker --> Second part.</p></div>',
		);
		const root = doc.getElementById('root');
		const segments = root ? createSegmenter().segmentRoot(root) : [];
		const engine = createTextApplicationEngine();
		const paragraph = doc.getElementById('block');

		const segment = requireSegment(segments, 0);

		expect(engine.applyTextSegment(segment, 'Перевод')).toEqual({ status: 'applied' });
		expect(paragraph?.textContent).toBe('Перевод');
		expect(
			[...(paragraph?.childNodes ?? [])].some((node) => node.nodeType === Node.COMMENT_NODE),
		).toBe(true);
	});

	it('translates contiguous multi-node segments inside the first touched node', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">First part. Second part.</p></div>',
		);
		const paragraph = doc.getElementById('block');
		const view = doc.defaultView;

		if (!paragraph || !view || !(paragraph.firstChild instanceof view.Text)) {
			throw new Error('Expected a paragraph with a text node.');
		}

		const firstNode = paragraph.firstChild;
		firstNode.splitText(11);

		const root = doc.getElementById('root');
		const segments = root ? createSegmenter().segmentRoot(root) : [];
		const engine = createTextApplicationEngine();

		expect(segments).toHaveLength(1);
		const segment = requireSegment(segments, 0);
		expect(segment.snapshot.textRanges).toHaveLength(2);

		expect(engine.applyTextSegment(segment, 'Целиком')).toEqual({ status: 'applied' });
		expect(paragraph?.textContent).toBe('Целиком');
		expect(firstNode.data).toBe('Целиком');
		expect(firstNode.nextSibling?.textContent).toBe('');
	});

	it('marks a detached node as discarded and keeps its content decision final', () => {
		const fixture = createAppliedSegment('Just a sentence.');
		const editedValue = 'edited before detach';

		fixture.node.data = editedValue;
		fixture.node.remove();

		expect(fixture.engine.restoreTextSegment(fixture.segment.segmentId)).toEqual({
			status: 'discarded',
			unrestorableSegmentIds: [fixture.segment.segmentId],
		});
		expect(fixture.engine.restoreAllTextSpans()).toEqual({
			status: 'discarded',
			unrestorableSegmentIds: [fixture.segment.segmentId],
		});
	});

	it.each(['segment', 'all'] as const)(
		'does not restore text adopted by another document (%s)',
		(scope) => {
			const fixture = createAppliedSegment('Just a sentence.');
			const parent = fixture.node.parentElement as Element;
			const destination = createTestDocument('');
			destination.body.append(destination.adoptNode(parent));

			const result =
				scope === 'segment'
					? fixture.engine.restoreTextSegment(fixture.segment.segmentId)
					: fixture.engine.restoreAllTextSpans();

			expect(result).toEqual({
				status: 'discarded',
				unrestorableSegmentIds: [fixture.segment.segmentId],
			});
			expect(fixture.node.data).toBe('Перевод');
			expect(fixture.engine.trackedNodeCount()).toBe(0);
		},
	);

	it('rejects a second application of the same segment', () => {
		const fixture = createAppliedSegment('Just a sentence.');

		expect(fixture.engine.applyTextSegment(fixture.segment, 'Перевод ещё раз')).toEqual({
			status: 'rejected',
			reason: 'already-applied',
			detail: 'Segment has already been applied to this range.',
		});
	});

	it('rejects empty translation output', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const first = requireSegment(segments, 0);

		expect(engine.applyTextSegment(first, '   ')).toEqual({
			status: 'rejected',
			reason: 'empty-output',
			detail: 'Translation output is empty.',
		});
	});

	it('reports source freshness for pending and applied ranges', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const first = segments[0];
		const second = segments[1];

		if (!first || !second) {
			throw new Error('Expected at least two segments.');
		}

		for (const range of first.snapshot.textRanges) {
			expect(engine.isTextNodeSourceUnchanged(range)).toBe(true);
		}

		expect(engine.applyTextSegment(first, 'T1')).toEqual({ status: 'applied' });

		for (const range of first.snapshot.textRanges) {
			expect(engine.isTextNodeSourceUnchanged(range)).toBe(true);
		}

		textNodeOf(second).data = `${textNodeOf(second).data}!`;

		for (const range of second.snapshot.textRanges) {
			expect(engine.isTextNodeSourceUnchanged(range)).toBe(false);
		}
	});

	it('restores remaining segments after a partial discard of a shared node', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const first = requireSegment(segments, 0);
		const second = requireSegment(segments, 1);

		engine.applyTextSegment(first, 'T1');
		engine.applyTextSegment(second, 'T2');
		const afterBoth = node.data;

		engine.discardTextSegment(first.segmentId);
		expect(node.data).toBe(afterBoth);

		expect(engine.restoreTextSegment(second.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(node.data).toBe(`T1Three. Four. Five. Six.`);
	});

	it('keeps discarded translations as an unmanaged overlay through restoreAll', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const first = requireSegment(segments, 0);

		for (const [index, segment] of segments.entries()) {
			engine.applyTextSegment(segment, `T${index + 1}`);
		}

		engine.discardTextSegment(first.segmentId);

		expect(engine.restoreAllTextSpans()).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(node.data).toBe(`T1Three. Four. Five. Six.`);
		expect(engine.trackedNodeCount()).toBe(1);
		expect(engine.restoreTextSegment(first.segmentId)).toEqual({
			status: 'not-applied',
			unrestorableSegmentIds: [],
		});
		expect(engine.trackedNodeCount()).toBe(1);
	});

	it('releases the node record after the final successful restore', () => {
		const fixture = createAppliedSegment('Just a sentence.');

		expect(fixture.engine.trackedNodeCount()).toBe(1);
		expect(fixture.engine.restoreTextSegment(fixture.segment.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(fixture.engine.trackedNodeCount()).toBe(0);
	});

	it('releases the node record on a conflict while keeping the terminal outcome', () => {
		const fixture = createAppliedSegment('Just a sentence.');
		const editedValue = 'site content';

		fixture.node.data = editedValue;

		expect(fixture.engine.restoreTextSegment(fixture.segment.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [fixture.segment.segmentId],
		});
		expect(fixture.engine.trackedNodeCount()).toBe(0);
		expect(fixture.engine.restoreTextSegment(fixture.segment.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [fixture.segment.segmentId],
		});
		expect(fixture.node.data).toBe(editedValue);
	});

	it('keeps discarded segments out of later conflict reporting', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const node = textNodeOf(requireSegment(segments, 0));
		const first = requireSegment(segments, 0);
		const second = requireSegment(segments, 1);

		engine.applyTextSegment(first, 'T1');
		engine.applyTextSegment(second, 'T2');
		engine.discardTextSegment(first.segmentId);

		const editedValue = `${node.data} (edited by site)`;
		node.data = editedValue;

		expect(engine.restoreTextSegment(second.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [second.segmentId],
		});
		expect(engine.restoreTextSegment(first.segmentId)).toEqual({
			status: 'not-applied',
			unrestorableSegmentIds: [],
		});
		expect(node.data).toBe(editedValue);
	});

	it('drops discarded-only records when the node is detached', () => {
		const fixture = createAppliedSegment('Just a sentence.');

		fixture.engine.discardTextSegment(fixture.segment.segmentId);
		fixture.node.remove();

		expect(fixture.engine.trackedNodeCount()).toBe(1);

		fixture.engine.restoreAllTextSpans();

		expect(fixture.engine.trackedNodeCount()).toBe(0);
	});

	it('keeps a connected discarded-only overlay record for pending siblings', () => {
		const { segments } = segmentSharedTextNode();
		const engine = createTextApplicationEngine();
		const first = requireSegment(segments, 0);

		engine.applyTextSegment(first, 'T1');
		engine.discardTextSegment(first.segmentId);

		expect(engine.trackedNodeCount()).toBe(1);

		engine.restoreAllTextSpans();

		expect(engine.trackedNodeCount()).toBe(1);
	});
});
