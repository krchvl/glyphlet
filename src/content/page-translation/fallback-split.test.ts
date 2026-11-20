// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { createSegmenter } from './segmenter';
import type { TranslationSegment } from './segmenter';
import { createTestDocument } from './testing';
import { buildFallbackSegments } from './fallback-split';

function segmentFrom(markup: string, maxSegmentLength?: number): TranslationSegment {
	const doc = createTestDocument(`<div id="root"><p id="block">${markup}</p></div>`);
	const segments = createSegmenter(
		maxSegmentLength === undefined ? {} : { maxSegmentLength },
	).segmentRoot(doc.getElementById('root') as Element);

	expect(segments).toHaveLength(1);

	return segments[0] as TranslationSegment;
}

function coveredRanges(children: readonly TranslationSegment[]) {
	return children.flatMap((child) => child.snapshot.textRanges);
}

describe('buildFallbackSegments', () => {
	it('splits a sentence with a marked phrase into text and marker segments', () => {
		const segment = segmentFrom('Click <strong>Create repository</strong>.');
		const children = buildFallbackSegments(segment);

		expect(children).toHaveLength(3);
		expect(children.map((child) => child.input.format)).toEqual(['text', 'text', 'text']);
		expect(children.map((child) => child.snapshot.container.localName)).toEqual([
			'p',
			'strong',
			'p',
		]);
		expect(children.map((child) => child.input.format === 'text' && child.input.text)).toEqual([
			'Click ',
			'Create repository',
			'.',
		]);
		expect(children.every((child) => child.fallback === true)).toBe(true);
		expect(children.every((child) => child.generation === 0)).toBe(true);
		expect(new Set(children.map((child) => child.segmentId)).size).toBe(3);

		const covered = coveredRanges(children);
		expect(covered).toHaveLength(segment.snapshot.textRanges.length);

		for (const range of segment.snapshot.textRanges) {
			expect(covered.filter((candidate) => candidate === range)).toHaveLength(1);
		}
	});

	it('builds a structured child for a nested marker subtree with trimmed chains', () => {
		const segment = segmentFrom('Keep <b>bold <i>nested</i> text</b> here.');
		const children = buildFallbackSegments(segment);

		expect(children).toHaveLength(3);

		const structured = children.find((child) => child.input.format === 'html');

		if (!structured || structured.input.format !== 'html') {
			throw new Error('Expected a structured fallback child.');
		}

		expect(structured.snapshot.container.localName).toBe('b');
		expect(structured.input.html).toBe('bold <i data-glyphlet-ref="2">nested</i> text');
		expect(structured.snapshot.inlineElements).toHaveLength(1);
		expect(structured.snapshot.inlineElements[0]?.marker).toBe('2');
		expect(structured.snapshot.inlineElements[0]?.ancestorChain).toEqual([]);

		for (const range of structured.snapshot.textRanges) {
			expect(
				range.ancestorChain.every((entry) => entry.element !== structured.snapshot.container),
			).toBe(true);
		}

		const covered = coveredRanges(children);

		for (const range of segment.snapshot.textRanges) {
			expect(covered.filter((candidate) => candidate.node === range.node)).toHaveLength(1);
		}
	});

	it('keeps the link attributes for an anchor-shaped marker child', () => {
		const segment = segmentFrom('Read <a href="/guide" target="_blank">the guide</a> now.');
		const children = buildFallbackSegments(segment);
		const marker = children.find((child) => child.snapshot.container.localName === 'a');

		expect(marker?.snapshot.containerLinkAttributes).toEqual({
			href: '/guide',
			target: '_blank',
			rel: null,
		});
	});

	it('partitions a multi-marker segment in document order without overlap', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">Before <strong>Bold</strong> Middle <a href="/x">Link</a> After</p></div>',
		);
		const block = doc.getElementById('block') as Element;
		const strong = block.querySelector('strong') as Element;
		const anchor = block.querySelector('a') as Element;
		const [before, middle, after] = [...block.childNodes].filter(
			(node) => node.nodeType === Node.TEXT_NODE,
		) as Text[];

		const makeRange = (node: Text, parent: Element) => ({
			node,
			parent,
			ancestorChain: [],
			startOffset: 0,
			endOffset: node.data.length,
			originalText: node.data,
			nodeText: node.data,
		});

		const segment: TranslationSegment = {
			segmentId: 'manual',
			rootContainer: block,
			input: { format: 'html', html: '' },
			lang: null,
			generation: 0,
			snapshot: {
				container: block,
				containerLinkAttributes: null,
				textRanges: [
					makeRange(before as Text, block),
					makeRange(strong.firstChild as Text, strong),
					makeRange(middle as Text, block),
					makeRange(anchor.firstChild as Text, anchor),
					makeRange(after as Text, block),
				],
				inlineElements: [
					{
						element: strong,
						tagName: 'strong',
						marker: '1',
						hasText: true,
						linkAttributes: null,
						ancestorChain: [],
					},
					{
						element: anchor,
						tagName: 'a',
						marker: '2',
						hasText: true,
						linkAttributes: { href: '/x', target: null, rel: null },
						ancestorChain: [],
					},
				],
			},
		};

		const children = buildFallbackSegments(segment);

		expect(children).toHaveLength(5);
		expect(children.map((child) => child.snapshot.container.localName)).toEqual([
			'p',
			'strong',
			'p',
			'a',
			'p',
		]);

		const covered = coveredRanges(children);
		expect(covered).toHaveLength(segment.snapshot.textRanges.length);

		for (const range of segment.snapshot.textRanges) {
			expect(covered.filter((candidate) => candidate === range)).toHaveLength(1);
		}
	});

	it('returns no fallback when the partition leaves a meaningful range uncovered', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">Before <strong>Bold</strong> After</p></div>',
		);
		const block = doc.getElementById('block') as Element;
		const strong = block.querySelector('strong') as Element;
		const stray = doc.createElement('span');
		stray.textContent = 'Stray';
		block.append(stray);

		const makeRange = (node: Text, parent: Element) => ({
			node,
			parent,
			ancestorChain: [],
			startOffset: 0,
			endOffset: node.data.length,
			originalText: node.data,
			nodeText: node.data,
		});

		const segment: TranslationSegment = {
			segmentId: 'manual',
			rootContainer: block,
			input: { format: 'html', html: '' },
			lang: null,
			generation: 0,
			snapshot: {
				container: block,
				containerLinkAttributes: null,
				textRanges: [
					makeRange(block.firstChild as Text, block),
					makeRange(strong.firstChild as Text, strong),
					makeRange(stray.firstChild as Text, stray),
				],
				inlineElements: [
					{
						element: strong,
						tagName: 'strong',
						marker: '1',
						hasText: true,
						linkAttributes: null,
						ancestorChain: [],
					},
				],
			},
		};

		expect(buildFallbackSegments(segment)).toEqual([]);
	});

	it('skips whitespace-only groups and still covers meaningful ranges once', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block"><strong>Bold</strong> <a href="/x">Link</a></p></div>',
		);
		const block = doc.getElementById('block') as Element;
		const strong = block.querySelector('strong') as Element;
		const anchor = block.querySelector('a') as Element;
		const whitespace = [...block.childNodes].find(
			(node) => node.nodeType === Node.TEXT_NODE,
		) as Text;

		const makeRange = (node: Text, parent: Element) => ({
			node,
			parent,
			ancestorChain: [],
			startOffset: 0,
			endOffset: node.data.length,
			originalText: node.data,
			nodeText: node.data,
		});

		const segment: TranslationSegment = {
			segmentId: 'manual',
			rootContainer: block,
			input: { format: 'html', html: '' },
			lang: null,
			generation: 0,
			snapshot: {
				container: block,
				containerLinkAttributes: null,
				textRanges: [
					makeRange(strong.firstChild as Text, strong),
					makeRange(whitespace, block),
					makeRange(anchor.firstChild as Text, anchor),
				],
				inlineElements: [
					{
						element: strong,
						tagName: 'strong',
						marker: '1',
						hasText: true,
						linkAttributes: null,
						ancestorChain: [],
					},
					{
						element: anchor,
						tagName: 'a',
						marker: '2',
						hasText: true,
						linkAttributes: { href: '/x', target: null, rel: null },
						ancestorChain: [],
					},
				],
			},
		};

		const children = buildFallbackSegments(segment);

		expect(children).toHaveLength(2);
		expect(children.map((child) => child.snapshot.container.localName)).toEqual(['strong', 'a']);
	});
});
