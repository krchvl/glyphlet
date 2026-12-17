// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { createSegmenter } from './segmenter';
import type { TranslationSegment } from './segmenter';
import { createTestDocument } from './testing';

const LONG_SENTENCE = 'This is a fairly long sentence that should not be split mid-word at all.';

function buildSegmenter(maxSegmentLength: number) {
	return createSegmenter({ maxSegmentLength });
}

function segmentText(segment: TranslationSegment): string {
	return segment.input.format === 'text' ? segment.input.text : segment.input.html;
}

describe('createSegmenter', () => {
	it('creates plain-text segments with the documented snapshot fields', () => {
		const doc = createTestDocument('<p id="root">One paragraph.</p>');
		const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element);

		expect(segments).toHaveLength(1);
		const segment = segments[0] as TranslationSegment;

		expect(segment.input).toEqual({ format: 'text', text: 'One paragraph.' });
		expect(segment.lang).toBeNull();
		expect(segment.generation).toBe(0);
		expect(segment.rootContainer.localName).toBe('p');
		expect(segment.snapshot.container).toBe(segment.rootContainer);
		expect(segment.snapshot.textRanges).toHaveLength(1);

		const range = segment.snapshot.textRanges[0];
		expect(range?.originalText).toBe('One paragraph.');
		expect(range?.node.data.slice(range.startOffset, range.endOffset)).toBe(range?.originalText);
		expect(range?.nodeText).toBe('One paragraph.');
		expect(range?.parent).toBe(segment.snapshot.container);
		expect(range?.ancestorChain).toEqual([]);
		expect(segment.snapshot.inlineElements).toEqual([]);
	});

	it('creates structured segments with markers and link attribute snapshots', () => {
		const doc = createTestDocument(
			'<p id="root">Read <a href="https://example.com/page" target="_blank" rel="noopener">this important</a> page.</p>',
		);
		const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element);

		expect(segments).toHaveLength(1);
		const segment = segments[0] as TranslationSegment;

		expect(segment.input.format).toBe('html');
		expect(segment.input.format === 'html' && segment.input.html).toBe(
			'Read <a data-glyphlet-ref="1">this important</a> page.',
		);
		expect(segment.snapshot.containerLinkAttributes).toBeNull();

		const [inline] = segment.snapshot.inlineElements;
		expect(inline?.tagName).toBe('a');
		expect(inline?.marker).toBe('1');
		expect(inline?.element.getAttribute('href')).toBe('https://example.com/page');
		expect(inline?.linkAttributes).toEqual({
			href: 'https://example.com/page',
			target: '_blank',
			rel: 'noopener',
		});
		expect(inline?.ancestorChain).toEqual([]);

		const [leadingRange, trailingRange] = segment.snapshot.textRanges;
		expect(leadingRange?.parent).toBe(segment.snapshot.container);
		expect(leadingRange?.ancestorChain).toEqual([]);
		expect(leadingRange?.nodeText).toBe(leadingRange?.node.data);
		expect(trailingRange?.nodeText).toBe(trailingRange?.node.data);
	});

	it('captures ancestor chains for nested inline elements and their text', () => {
		const doc = createTestDocument('<p id="root">Keep <b>bold <i>nested</i> text</b> here.</p>');
		const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element);

		expect(segments).toHaveLength(1);
		const segment = segments[0] as TranslationSegment;

		expect(segment.input.format === 'html' && segment.input.html).toBe(
			'Keep <b data-glyphlet-ref="1">bold <i data-glyphlet-ref="2">nested</i> text</b> here.',
		);

		const [bold, italic] = segment.snapshot.inlineElements;
		expect(bold?.marker).toBe('1');
		expect(bold?.ancestorChain).toEqual([]);

		expect(italic?.marker).toBe('2');
		expect(italic?.ancestorChain).toHaveLength(1);
		expect(italic?.ancestorChain[0]?.element).toBe(bold?.element);
		expect(italic?.ancestorChain[0]?.marker).toBe('1');

		const ranges = segment.snapshot.textRanges;
		const boldText = ranges.find((range) => range.originalText === 'bold ');
		const nestedText = ranges.find((range) => range.originalText === 'nested');
		expect(boldText?.parent).toBe(bold?.element);
		expect(boldText?.ancestorChain).toEqual([]);
		expect(nestedText?.parent).toBe(italic?.element);
		expect(nestedText?.ancestorChain.map((entry) => entry.element)).toEqual([bold?.element]);
	});

	it('captures link attributes for a lang-carrying anchor that acts as the run container', () => {
		const doc = createTestDocument(
			'<p lang="en"><a lang="de" href="/de" target="_blank" rel="noopener">Deutscher Link</a></p>',
		);
		const segments = buildSegmenter(2000).segmentRoot(doc.body);

		expect(segments).toHaveLength(1);
		const segment = segments[0] as TranslationSegment;

		expect(segment.snapshot.inlineElements).toEqual([]);
		expect(segment.snapshot.containerLinkAttributes).toEqual({
			href: '/de',
			target: '_blank',
			rel: 'noopener',
		});
	});

	it('keeps segment identifiers unique', () => {
		const doc = createTestDocument('<p>One.</p><p>Two.</p><p>Three.</p>');
		const segments = buildSegmenter(2000).segmentRoot(doc.body);

		const identifiers = new Set(segments.map((segment) => segment.segmentId));
		expect(identifiers.size).toBe(segments.length);
	});

	it('does not produce segments from conflicted runs', () => {
		const doc = createTestDocument('<p><a href="/x">First<br>Second</a></p>');
		const segments = buildSegmenter(2000).segmentRoot(doc.body);

		expect(segments).toEqual([]);
	});

	it('produces a plain segment for block content inside a block-level link', () => {
		const doc = createTestDocument(
			'<div id="root"><a href="/story"><div><p>Headline</p></div></a></div>',
		);
		const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element);

		expect(segments).toHaveLength(1);
		const segment = segments[0] as TranslationSegment;

		expect(segment.input).toEqual({ format: 'text', text: 'Headline' });
		expect(segment.rootContainer.localName).toBe('p');
		expect(segment.snapshot.inlineElements).toEqual([]);
	});

	it('rejects the pass when the signal is already aborted', () => {
		const doc = createTestDocument('<p>A</p>');
		const controller = new AbortController();
		controller.abort();

		expect(() =>
			buildSegmenter(2000).segmentRoot(doc.body, { signal: controller.signal }),
		).toThrow();
	});

	it('reports hidden text-bearing elements while skipping them', () => {
		const doc = createTestDocument(
			'<div id="root"><p>Visible text.</p>' +
				'<div id="panel" style="display:none">Hidden menu item.</div>' +
				'<span id="ghost" hidden>Hidden badge</span>' +
				'<p><span id="invisible" style="visibility:hidden">Invisible words</span></p>' +
				'<div id="aria" aria-hidden="true">Aria-only text</div>' +
				'</div>',
		);
		const reported: string[] = [];
		const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element, {
			onHiddenElement: (element) => reported.push(element.id),
		});

		expect(reported).toEqual(['panel', 'ghost', 'invisible']);
		const text = segments.map((segment) => segmentText(segment as TranslationSegment)).join(' ');
		expect(text).toContain('Visible text.');
		expect(text).toContain('Aria-only text');
		expect(text).not.toContain('Hidden');
	});

	it('reports only the topmost hidden element of a nested hidden subtree', () => {
		const doc = createTestDocument(
			'<div id="root"><div id="outer" style="display:none"><div id="inner" style="display:none">Deep text</div></div></div>',
		);
		const reported: string[] = [];
		buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element, {
			onHiddenElement: (element) => reported.push(element.id),
		});

		expect(reported).toEqual(['outer']);
	});

	it('does not report hidden elements without meaningful text', () => {
		const doc = createTestDocument(
			'<div id="root"><p>Visible text.</p><div id="empty" style="display:none">   </div><div id="spacer" hidden></div></div>',
		);
		const reported: string[] = [];
		buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element, {
			onHiddenElement: (element) => reported.push(element.id),
		});

		expect(reported).toEqual([]);
	});

	describe('oversized splitting', () => {
		it('splits a long plain-text node at sentence boundaries without dividing words', () => {
			const doc = createTestDocument('<p>One. Two. Three. Four. Five.</p>');
			const segments = buildSegmenter(10).segmentRoot(doc.body);

			expect(segments.length).toBeGreaterThan(1);

			const payloads = segments.map(segmentText);
			const joined = payloads.join('');
			expect(joined.replace(/\s+/g, ' ').trim()).toBe('One. Two. Three. Four. Five.');

			for (const payload of payloads) {
				expect(payload.length).toBeLessThanOrEqual(10);
				expect(payload.trimEnd().endsWith('.')).toBe(true);
			}

			const node = segments[0]?.snapshot.textRanges[0]?.node;
			expect(node).toBeDefined();

			const ranges = segments.flatMap((segment) => segment.snapshot.textRanges);
			const sorted = [...ranges].sort((a, b) => a.startOffset - b.startOffset);
			for (let index = 1; index < sorted.length; index += 1) {
				const previous = sorted[index - 1];
				const current = sorted[index];
				expect(current?.startOffset).toBeGreaterThanOrEqual(previous?.endOffset ?? 0);
			}
		});

		it('renumbers markers per chunk', () => {
			const doc = createTestDocument(
				'<p>First sentence one. <b>Second sentence two.</b> Third sentence three.</p>',
			);
			const segments = buildSegmenter(25).segmentRoot(doc.body);

			const structured = segments.filter((segment) => segment.input.format === 'html');
			expect(structured.length).toBeGreaterThan(0);

			for (const segment of structured) {
				const markers = segment.snapshot.inlineElements.map((entry) => Number(entry.marker));
				expect(markers).toEqual(markers.map((_, index) => index + 1));
			}
		});

		it('does not split a sentence that lives inside a serialized inline element', () => {
			const doc = createTestDocument(`<p><a href="/x">${LONG_SENTENCE} ${LONG_SENTENCE}</a></p>`);
			const segments = buildSegmenter(40).segmentRoot(doc.body);

			expect(segments).toHaveLength(1);
			expect(segmentText(segments[0] as TranslationSegment).length).toBeGreaterThan(40);
		});

		it('keeps an unsplittable oversized segment whole', () => {
			const doc = createTestDocument(`<p>${LONG_SENTENCE}</p>`);
			const segments = buildSegmenter(20).segmentRoot(doc.body);

			expect(segments).toHaveLength(1);
			expect(segmentText(segments[0] as TranslationSegment)).toBe(LONG_SENTENCE);
		});

		it('splits runs over the marker budget so each chunk carries one marker', () => {
			const doc = createTestDocument(
				'<p id="root"><a href="/a">Update to Go 1.27 (</a><a href="/b">#63902</a><a href="/c">)</a></p>',
			);
			const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element);

			expect(segments.length).toBeGreaterThan(1);
			for (const segment of segments) {
				expect(segment.snapshot.inlineElements).toHaveLength(1);
			}

			const joined = segments.map(segmentText).join('');
			expect(joined).toContain('Update to Go 1.27 (');
			expect(joined).toContain('#63902');
		});

		it('keeps an un-splittable multi-marker span whole without shedding fragments', () => {
			const doc = createTestDocument('<p id="root">Keep <b>bold <i>nested</i> text</b> here.</p>');
			const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element);

			expect(segments).toHaveLength(1);
			expect(segmentText(segments[0] as TranslationSegment)).toContain('Keep');
		});

		it('splits a marker-heavy paragraph at sentence boundaries when over the budget', () => {
			const doc = createTestDocument(
				'<p id="root">First <a href="/x">part here</a>. Second <a href="/y">part here</a>. Third <a href="/z">part here</a>.</p>',
			);
			const segments = buildSegmenter(2000).segmentRoot(doc.getElementById('root') as Element);

			expect(segments.length).toBeGreaterThanOrEqual(2);
			for (const segment of segments) {
				expect(segment.snapshot.inlineElements).toHaveLength(1);
			}

			const joined = segments.map(segmentText).join(' ');
			expect(joined).toContain('First');
			expect(joined).toContain('Third');
		});

		it('splits inside a lang-container anchor into chunks sharing the container', () => {
			const doc = createTestDocument(
				'<p lang="en"><a lang="de" href="/artikel">Erster Satz hier. Zweiter Satz hier. Dritter Satz hier.</a></p>',
			);
			const segments = buildSegmenter(20).segmentRoot(doc.body);

			expect(segments.length).toBeGreaterThan(1);
			for (const segment of segments) {
				expect(segment.rootContainer.localName).toBe('a');
				expect(segment.lang).toBe('de');
				expect(segment.snapshot.inlineElements).toEqual([]);
			}

			const first = segments[0]?.snapshot.textRanges[0];
			expect(first?.node.parentElement?.localName).toBe('a');
			expect(first?.originalText.startsWith('Erster')).toBe(true);
		});

		it('does not emit a segment for a whitespace-only chunk', () => {
			const doc = createTestDocument('<p>One. Two.    </p>');
			const segments = buildSegmenter(8).segmentRoot(doc.body);

			for (const segment of segments) {
				expect(segmentText(segment).trim().length).toBeGreaterThan(0);
			}
		});

		it('isolates an oversized first sentence and keeps splitting the rest', () => {
			const doc = createTestDocument(`<p>${LONG_SENTENCE} Short two. Short three.</p>`);
			const segments = buildSegmenter(20).segmentRoot(doc.body);

			expect(segments.length).toBeGreaterThan(1);

			const first = segmentText(segments[0] as TranslationSegment);
			expect(first.startsWith(LONG_SENTENCE)).toBe(true);
			expect(first.length).toBeLessThanOrEqual(LONG_SENTENCE.length + 1);

			const rest = segments.slice(1).map(segmentText);
			expect(rest.join(' ')).toContain('Short two.');
			expect(rest.join(' ')).toContain('Short three.');
			for (const payload of rest) {
				expect(payload.length).toBeLessThanOrEqual(20);
			}
		});

		it('falls back to the default locale for a structurally invalid lang tag', () => {
			const doc = createTestDocument('<p lang="!!invalid!!">One. Two. Three.</p>');
			const segments = buildSegmenter(10).segmentRoot(doc.body);

			expect(segments.length).toBeGreaterThan(1);
			for (const segment of segments) {
				expect(segmentText(segment).trimEnd().endsWith('.')).toBe(true);
			}
		});

		it('maps a CRLF segment break onto the full source range', () => {
			const doc = createTestDocument('');
			const p = doc.createElement('p');
			p.style.whiteSpace = 'pre-line';
			p.append('A\r\nB. C.');
			doc.body.append(p);

			const segments = buildSegmenter(3).segmentRoot(doc.body);
			expect(segments.length).toBeGreaterThan(1);

			const first = segments[0] as TranslationSegment;
			expect(segmentText(first)).toBe('A\n');
			expect(first.snapshot.textRanges[0]?.originalText).toBe('A\r\n');

			const ranges = segments.flatMap((segment) => segment.snapshot.textRanges);
			const sorted = [...ranges].sort((a, b) => a.startOffset - b.startOffset);
			for (let index = 1; index < sorted.length; index += 1) {
				const previous = sorted[index - 1];
				const current = sorted[index];
				expect(current?.startOffset).toBeGreaterThanOrEqual(previous?.endOffset ?? 0);
			}
			expect(sorted.map((range) => range?.originalText).join('')).toBe('A\r\nB. C.');
		});
	});
});
