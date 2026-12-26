// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { createElementRulePolicy } from '@/content/element-rules/policy';
import type { ElementRule } from '@/shared/site-element-rules';

import { createSegmenter } from '../segmenter';
import type { SegmenterOptions, TranslationSegment } from '../segmenter';
import { createTestDocument } from '../testing';
import { createSegmentRenderer } from './renderer';
import type { SegmentOutput } from './renderer-types';
import { createRendererTestView } from './testing';

function createRendererFixture(
	containerHtml: string,
	maxSegmentLength?: number,
	options: SegmenterOptions = {},
) {
	const doc = createTestDocument(`<div id="root"><p id="block">${containerHtml}</p></div>`);
	const block = doc.getElementById('block');
	const root = doc.getElementById('root');
	const view = doc.defaultView;

	if (!block || !root || !view) {
		throw new Error('Fixture document is incomplete.');
	}

	const segmenter = createSegmenter(
		maxSegmentLength === undefined ? options : { ...options, maxSegmentLength },
	);
	const segments = segmenter.segmentRoot(root);
	const renderer = createSegmentRenderer(createRendererTestView(doc));

	return { doc, block, view, segments, renderer };
}

function requireSegment(segments: TranslationSegment[], index: number): TranslationSegment {
	const segment = segments[index];

	if (!segment) {
		throw new Error(`Expected a segment at index ${index}.`);
	}

	return segment;
}

function textOutput(text: string): SegmentOutput {
	return { format: 'text', text };
}

function htmlOutput(html: string): SegmentOutput {
	return { format: 'html', html };
}

describe('createSegmentRenderer', () => {
	it('applies a plain-text segment in place', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		expect(fixture.renderer.apply(segment, textOutput('Перевод'))).toEqual({ status: 'applied' });
		expect(fixture.block.textContent).toBe('Перевод');
	});

	it('rejects a segment whose container became an editing host after segmentation', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		fixture.block.setAttribute('contenteditable', 'true');

		expect(fixture.renderer.apply(segment, textOutput('Перевод'))).toEqual({
			status: 'rejected',
			reason: 'stale-source',
			detail: 'The container became an editing host after segmentation.',
		});
		expect(fixture.block.textContent).toBe('Just a sentence.');
	});

	it('rejects a segment under an ancestor that became editable', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		fixture.doc.getElementById('root')?.setAttribute('contenteditable', '');

		expect(fixture.renderer.apply(segment, textOutput('Перевод'))).toMatchObject({
			status: 'rejected',
			reason: 'stale-source',
		});
		expect(fixture.block.textContent).toBe('Just a sentence.');
	});

	it('rejects a structured segment whose inline element became editable', () => {
		const fixture = createRendererFixture('Read <a href="/page">this</a> page.');
		const segment = requireSegment(fixture.segments, 0);

		fixture.block.querySelector('a')?.setAttribute('contenteditable', 'true');

		expect(
			fixture.renderer.apply(segment, htmlOutput('Lea <a data-glyphlet-ref="1">esto</a> página.')),
		).toMatchObject({ status: 'rejected', reason: 'stale-source' });
		expect(fixture.block.textContent).toBe('Read this page.');
	});

	it('converts an unexpected structured failure into a rejected outcome', () => {
		const fixture = createRendererFixture('Read <a href="/page">this</a> page.');
		const segment = requireSegment(fixture.segments, 0);

		// A commit whose rollback also fails throws inside the builder: the
		// renderer must contain the exception instead of letting it escape
		// into the scheduler callback.
		const commitSpy = vi.spyOn(fixture.block, 'insertBefore').mockImplementation(() => {
			throw new Error('simulated DOM failure');
		});

		const outcome = fixture.renderer.apply(
			segment,
			htmlOutput('Lea <a data-glyphlet-ref="1">esto</a> página.'),
		);
		commitSpy.mockRestore();

		expect(outcome).toEqual({
			status: 'rejected',
			reason: 'invalid-output',
			detail: 'Structured apply failed: Commit rollback failed: simulated DOM failure',
		});
	});

	it('rejects a pending structured sibling after its recorded parent leaves the document', () => {
		const fixture = createRendererFixture(
			'<a href="/page">First sentence.</a><b>Second sentence.</b>',
		);
		expect(fixture.segments).toHaveLength(2);
		const first = requireSegment(fixture.segments, 0);
		const second = requireSegment(fixture.segments, 1);
		expect(
			fixture.renderer.apply(first, htmlOutput('<a data-glyphlet-ref="1">Primera frase.</a>')),
		).toEqual({ status: 'applied' });

		const destination = createTestDocument('');
		destination.body.append(destination.adoptNode(fixture.block));

		expect(fixture.renderer.isSourceUnchanged(second)).toBe(false);
		expect(
			fixture.renderer.apply(second, htmlOutput('<b data-glyphlet-ref="1">Segunda frase.</b>')),
		).toMatchObject({ status: 'rejected', reason: 'stale-source' });
		expect(fixture.block.textContent).toBe('Primera frase.Second sentence.');
	});

	it.each([
		['Just a sentence.', textOutput('Перевод')],
		[
			'Read <a href="/page">this</a> page.',
			htmlOutput('Lea <a data-glyphlet-ref="1">esto</a> página.'),
		],
	] as const)('rejects source adopted before its first apply: %s', (source, output) => {
		const fixture = createRendererFixture(source);
		const segment = requireSegment(fixture.segments, 0);
		const originalText = fixture.block.textContent;
		const destination = createTestDocument('');
		destination.body.append(destination.adoptNode(fixture.block));

		expect(fixture.renderer.isSourceUnchanged(segment)).toBe(false);
		expect(fixture.renderer.apply(segment, output)).toMatchObject({
			status: 'rejected',
			reason: 'stale-source',
		});
		expect(fixture.block.textContent).toBe(originalText);
	});

	it('rejects a segment whose document switched to design mode after segmentation', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		fixture.doc.designMode = 'on';

		expect(fixture.renderer.apply(segment, textOutput('Перевод'))).toEqual({
			status: 'rejected',
			reason: 'stale-source',
			detail: 'The document switched to design mode after segmentation.',
		});
		expect(fixture.block.textContent).toBe('Just a sentence.');

		fixture.doc.designMode = 'off';
	});

	it('applies a block segment inside a block-level link without replacing the anchor', () => {
		const doc = createTestDocument(
			'<div id="root"><a id="link" href="/story"><div><p id="headline">Headline</p></div></a></div>',
		);
		const root = doc.getElementById('root') as Element;
		const segments = createSegmenter().segmentRoot(root);
		const renderer = createSegmentRenderer(createRendererTestView(doc));

		expect(renderer.apply(requireSegment(segments, 0), textOutput('Заголовок'))).toEqual({
			status: 'applied',
		});
		expect(doc.getElementById('link')?.getAttribute('href')).toBe('/story');
		expect(doc.getElementById('headline')?.textContent).toBe('Заголовок');
	});

	it('applies a structured segment end to end through sanitize, validation, and commit', () => {
		const fixture = createRendererFixture(
			'Read <a href="/page" target="_blank">this important</a> page.',
		);
		const segment = requireSegment(fixture.segments, 0);
		const anchor = segment.snapshot.inlineElements[0]?.element;

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		expect(
			fixture.renderer.apply(
				segment,
				htmlOutput('Lea <a data-glyphlet-ref="1">esto importante</a> página.'),
			),
		).toEqual({
			status: 'applied',
		});

		expect(fixture.block.textContent).toBe('Lea esto importante página.');
		expect(fixture.block.querySelector('a')).toBe(anchor);
		expect(anchor.getAttribute('href')).toBe('/page');
	});

	it('rejects a format mismatch and an empty output', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		expect(fixture.renderer.apply(segment, htmlOutput('<b data-glyphlet-ref="1">x</b>'))).toEqual({
			status: 'rejected',
			reason: 'format-mismatch',
			detail: 'Output format does not match the segment input format.',
		});
		expect(fixture.renderer.apply(segment, textOutput('   '))).toEqual({
			status: 'rejected',
			reason: 'empty-output',
			detail: 'Translation output is empty.',
		});
		expect(fixture.block.textContent).toBe('Just a sentence.');
	});

	it('rejects a second application of the same segment', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		expect(fixture.renderer.apply(segment, textOutput('Перевод'))).toEqual({ status: 'applied' });
		expect(fixture.renderer.apply(segment, textOutput('Другой перевод'))).toEqual({
			status: 'rejected',
			reason: 'already-applied',
			detail: 'Segment has already been applied.',
		});
	});

	it('rejects structured output whose marker was dropped by the engine', () => {
		const fixture = createRendererFixture('Read <a href="/page">this</a> page.');
		const segment = requireSegment(fixture.segments, 0);

		expect(fixture.renderer.apply(segment, htmlOutput('Lea <a>esto</a> página.'))).toEqual({
			status: 'rejected',
			reason: 'invalid-output',
			detail: 'Element <a> must carry exactly one reference marker.',
		});
		expect(fixture.block.textContent).toBe('Read this page.');
	});

	it('rejects the structured apply when the source moved after segmentation', () => {
		const fixture = createRendererFixture('Read <a href="/page">this</a> page.');
		const segment = requireSegment(fixture.segments, 0);
		const anchor = segment.snapshot.inlineElements[0]?.element;

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		const elsewhere = fixture.doc.createElement('aside');
		fixture.doc.body.appendChild(elsewhere);
		elsewhere.appendChild(anchor);

		expect(fixture.renderer.isSourceUnchanged(segment)).toBe(false);
		expect(
			fixture.renderer.apply(segment, htmlOutput('Lea <a data-glyphlet-ref="1">esto</a> página.')),
		).toEqual({
			status: 'rejected',
			reason: 'stale-source',
			detail: 'Source DOM changed since segmentation.',
		});
	});

	it('reports source freshness across pending and applied segments', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		expect(fixture.renderer.isSourceUnchanged(segment)).toBe(true);

		expect(fixture.renderer.apply(segment, textOutput('Перевод'))).toEqual({ status: 'applied' });
		expect(fixture.renderer.isSourceUnchanged(segment)).toBe(true);

		fixture.block.textContent = 'Изменено страницей';

		expect(fixture.renderer.isSourceUnchanged(segment)).toBe(false);
	});

	it('restores through the renderer and forgets the applied segment', () => {
		const fixture = createRendererFixture('Read <a href="/page">this important</a> page.');
		const segment = requireSegment(fixture.segments, 0);
		const originalText = fixture.block.textContent ?? '';
		const anchor = segment.snapshot.inlineElements[0]?.element;

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		fixture.renderer.apply(
			segment,
			htmlOutput('Lea <a data-glyphlet-ref="1">esto importante</a> página.'),
		);

		expect(fixture.renderer.restoreSegment(segment.segmentId)).toEqual({
			segmentId: segment.segmentId,
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(fixture.block.textContent).toBe(originalText);
		expect(fixture.block.querySelector('a')).toBe(anchor);

		expect(fixture.renderer.restoreSegment(segment.segmentId)).toEqual({
			segmentId: segment.segmentId,
			status: 'not-applied',
			unrestorableSegmentIds: [],
		});
	});

	it('restores all applied segments in reverse application order', () => {
		const fixture = createRendererFixture(
			'Some <b>bold words</b> first sentence. More text here <i>italic words</i> final sentence.',
			70,
		);
		const originalText = fixture.block.textContent ?? '';

		expect(fixture.segments).toHaveLength(2);

		const first = requireSegment(fixture.segments, 0);
		const second = requireSegment(fixture.segments, 1);

		expect(
			fixture.renderer.apply(
				first,
				htmlOutput('Algunas <b data-glyphlet-ref="1">palabras</b> primera frase. '),
			),
		).toEqual({
			status: 'applied',
		});
		expect(
			fixture.renderer.apply(
				second,
				htmlOutput(' Más texto aquí <i data-glyphlet-ref="1">palabras</i> frase final.'),
			),
		).toEqual({
			status: 'applied',
		});

		const report = fixture.renderer.restoreAll();

		expect(report.status).toBe('restored');
		expect(report.segments.map((entry) => entry.segmentId)).toEqual([
			second.segmentId,
			first.segmentId,
		]);
		expect(report.unrestorableSegmentIds).toEqual([]);
		expect(fixture.block.textContent).toBe(originalText);
		expect(fixture.renderer.restoreAll()).toEqual({
			status: 'not-applied',
			segments: [],
			unrestorableSegmentIds: [],
		});
	});

	it('stops managing a discarded segment without touching its content', () => {
		const fixture = createRendererFixture('Just a sentence.');
		const segment = requireSegment(fixture.segments, 0);

		fixture.renderer.apply(segment, textOutput('Перевод'));
		fixture.renderer.discardSegment(segment.segmentId);

		expect(fixture.block.textContent).toBe('Перевод');
		expect(fixture.renderer.restoreSegment(segment.segmentId)).toEqual({
			segmentId: segment.segmentId,
			status: 'not-applied',
			unrestorableSegmentIds: [],
		});
		expect(fixture.renderer.restoreAll()).toEqual({
			status: 'not-applied',
			segments: [],
			unrestorableSegmentIds: [],
		});
	});
});

describe('user element exclusions in rendering', () => {
	function ruleFor(selector: string): ElementRule {
		return { id: 'rule', selector, label: selector, enabled: true, createdAt: 0 };
	}

	it('keeps an excluded subtree in place inside a translated block and restores it exactly', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">Read the <span class="ad">sponsored</span> story.</p></div>',
		);
		const root = doc.getElementById('root') as Element;
		const block = doc.getElementById('block') as Element;
		const ad = doc.querySelector('.ad') as Element;
		const policy = createElementRulePolicy(doc, [ruleFor('.ad')]);
		const segmenter = createSegmenter({ userExclusions: policy });
		const renderer = createSegmentRenderer(createRendererTestView(doc));
		const originalHtml = block.innerHTML;
		const originalAd = ad.textContent;

		const segments = segmenter.segmentRoot(root);

		expect(segments.length).toBeGreaterThan(0);

		for (const segment of segments) {
			expect(segment.rootContainer).toBe(block);
			const outcome = renderer.apply(
				segment,
				segment.input.format === 'text'
					? { format: 'text', text: 'translated text' }
					: { format: 'html', html: '<a data-glyphlet-ref="1">translated link</a>' },
			);

			expect(outcome.status).toBe('applied');
		}

		expect(doc.querySelector('.ad')).toBe(ad);
		expect(ad.textContent).toBe(originalAd);
		expect(block.textContent).not.toContain('story.');

		const report = renderer.restoreAll();

		expect(report.status).toBe('restored');
		expect(block.innerHTML).toBe(originalHtml);
		expect(doc.querySelector('.ad')).toBe(ad);
	});
});
