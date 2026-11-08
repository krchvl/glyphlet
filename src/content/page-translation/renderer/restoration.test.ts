// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { createSegmenter } from '../segmenter';
import type { TranslationSegment } from '../segmenter';
import { createTestDocument } from '../testing';
import { createSegmentRenderer } from './renderer';
import type { SegmentRenderer } from './renderer';
import { createRendererTestView } from './testing';

function createAppliedRenderer(): {
	renderer: SegmentRenderer;
	block: Element;
	first: TranslationSegment;
	second: TranslationSegment;
	originalText: string;
} {
	const doc = createTestDocument(
		'<div id="root"><p id="block">Some <b>bold words</b> first sentence. More text here <i>italic words</i> final sentence.</p></div>',
	);
	const block = doc.getElementById('block');
	const root = doc.getElementById('root');
	const view = doc.defaultView;

	if (!block || !root || !view) {
		throw new Error('Fixture document is incomplete.');
	}

	const segments = createSegmenter({ maxSegmentLength: 70 }).segmentRoot(root);
	const first = segments[0];
	const second = segments[1];
	const renderer = createSegmentRenderer(createRendererTestView(doc));

	if (!first || !second || segments.length !== 2) {
		throw new Error('Expected exactly two segments sharing one container.');
	}

	const apply = (html: string): void => {
		const outcome = renderer.apply(first, { format: 'html', html });

		if (outcome.status !== 'applied') {
			throw new Error(`First segment was rejected: ${outcome.status}`);
		}
	};

	apply('Algunas <b data-glyphlet-ref="1">palabras</b> primera frase. ');

	const secondOutcome = renderer.apply(second, {
		format: 'html',
		html: 'Más texto aquí <i data-glyphlet-ref="1">palabras</i> frase final.',
	});

	if (secondOutcome.status !== 'applied') {
		throw new Error(`Second segment was rejected: ${secondOutcome.status}`);
	}

	return { renderer, block, first, second, originalText: block.textContent ?? '' };
}

function appliedTextNode(block: Element, value: string): Text {
	for (const child of block.childNodes) {
		if (child.nodeType === Node.TEXT_NODE && child.nodeValue === value) {
			return child as Text;
		}
	}

	throw new Error(`Applied text node "${value}" not found.`);
}

describe('createRestorationExecutor', () => {
	it('keeps reporting the terminal conflict for repeated restore attempts', () => {
		const fixture = createAppliedRenderer();
		const translated = appliedTextNode(fixture.block, 'Algunas ');
		translated.data = 'Algunas! ';

		const firstReport = fixture.renderer.restoreSegment(fixture.first.segmentId);
		expect(firstReport.status).toBe('conflicted');
		expect(firstReport.unrestorableSegmentIds).toContain(fixture.first.segmentId);

		expect(fixture.renderer.restoreSegment(fixture.first.segmentId)).toEqual({
			segmentId: fixture.first.segmentId,
			status: 'conflicted',
			unrestorableSegmentIds: [fixture.first.segmentId],
		});
		expect(translated.data).toBe('Algunas! ');
	});

	it('restores a neighbouring segment of the same container despite the conflict', () => {
		const fixture = createAppliedRenderer();
		const translated = appliedTextNode(fixture.block, 'Algunas ');
		translated.data = 'Algunas! ';

		const secondReport = fixture.renderer.restoreSegment(fixture.second.segmentId);

		expect(secondReport.status).toBe('restored');
		expect(secondReport.unrestorableSegmentIds).toEqual([]);

		expect(fixture.block.textContent).toBe(
			'Algunas! palabras primera frase. More text here italic words final sentence.',
		);
	});

	it('aggregates restoreAll reports and keeps conflicted segments memory-bound', () => {
		const fixture = createAppliedRenderer();
		const translated = appliedTextNode(fixture.block, 'Algunas ');
		translated.data = 'Algunas! ';

		const report = fixture.renderer.restoreAll();

		expect(report.status).toBe('conflicted');
		expect(report.segments).toHaveLength(2);
		expect(report.unrestorableSegmentIds).toEqual([fixture.first.segmentId]);
		expect(translated.data).toBe('Algunas! ');

		expect(fixture.block.textContent).toBe(
			'Algunas! bold words primera frase.  first sentence. More text here italic words final sentence.',
		);

		expect(fixture.renderer.restoreAll().status).toBe('conflicted');

		fixture.renderer.discardSegment(fixture.first.segmentId);

		expect(fixture.renderer.restoreAll()).toEqual({
			status: 'not-applied',
			segments: [],
			unrestorableSegmentIds: [],
		});
		expect(translated.data).toBe('Algunas! ');
	});
});
