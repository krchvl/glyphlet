// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { createSegmenter } from '../segmenter';
import type { TranslationSegment } from '../segmenter';
import { createTestDocument } from '../testing';
import { createTranslationSanitizer } from './sanitizer';
import type { RenderOutcome } from './renderer-types';
import { createStructuredBuilder } from './structured-builder';
import type { StructuredBuildPlan } from './structured-builder';
import { validateSanitizedFragment } from './structured-validation';
import { createRendererTestView } from './testing';
import { createTextApplicationEngine } from './text-application';

function createStructuredFixture(
	containerHtml: string,
	engineOutputHtml: string,
	maxSegmentLength?: number,
) {
	const doc = createTestDocument(`<div id="root"><p id="block">${containerHtml}</p></div>`);
	const block = doc.getElementById('block');
	const root = doc.getElementById('root');
	const view = doc.defaultView;

	if (!block || !root || !view) {
		throw new Error('Fixture document is incomplete.');
	}

	const segmenter = createSegmenter(maxSegmentLength === undefined ? {} : { maxSegmentLength });
	const segments = segmenter.segmentRoot(root);
	const segment = segments[0] as TranslationSegment;

	if (segments.length !== 1) {
		throw new Error(`Expected exactly one segment, received ${segments.length}.`);
	}

	const textEngine = createTextApplicationEngine();
	const builder = createStructuredBuilder(textEngine);
	const { sanitize } = createTranslationSanitizer(createRendererTestView(doc));
	const registry = new Set(segment.snapshot.inlineElements.map((entry) => entry.marker));
	const fragment = sanitize(engineOutputHtml, registry);

	if (!fragment) {
		throw new Error('Fixture engine output failed sanitization.');
	}

	const validation = validateSanitizedFragment(fragment, segment);

	if (!validation.valid) {
		throw new Error(`Fixture engine output is invalid: ${validation.detail}`);
	}

	return { doc, view, block, root, segment, textEngine, builder, fragment };
}

function requirePlan(
	result:
		| { readonly ok: true; readonly plan: StructuredBuildPlan }
		| { readonly ok: false; readonly outcome: RenderOutcome },
): StructuredBuildPlan {
	if (!result.ok) {
		const detail = result.outcome.status === 'rejected' ? result.outcome.detail : 'unknown';
		throw new Error(`buildPlan rejected: ${detail}`);
	}

	return result.plan;
}

function appliedTextNode(block: Element, value: string): Text {
	for (const child of block.childNodes) {
		if (child.nodeType === Node.TEXT_NODE && child.nodeValue === value) {
			return child as Text;
		}
	}

	throw new Error(`Applied text node "${value}" not found.`);
}

describe('createStructuredBuilder', () => {
	it('applies the plan preserving element identity, attributes, and listeners', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page" target="_blank">this important</a> page.',
			'Lea <a data-glyphlet-ref="1">esto importante</a> página.',
		);
		const anchor = fixture.segment.snapshot.inlineElements[0]?.element;
		const leadingOriginal = fixture.block.childNodes[0];

		if (!anchor || !leadingOriginal) {
			throw new Error('Fixture is missing the anchor or the leading text node.');
		}

		let clicks = 0;
		anchor.addEventListener('click', () => {
			clicks += 1;
		});

		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		expect(fixture.builder.commitPlan(plan)).toEqual({ status: 'applied' });

		expect(fixture.block.querySelector('a')).toBe(anchor);
		expect(anchor.getAttribute('href')).toBe('/page');
		expect(anchor.getAttribute('target')).toBe('_blank');

		const firstChild = fixture.block.firstChild;
		expect(firstChild?.nodeType).toBe(Node.TEXT_NODE);
		expect(firstChild).not.toBe(leadingOriginal);
		expect(fixture.block.textContent).toBe('Lea esto importante página.');

		anchor.dispatchEvent(new fixture.view.Event('click'));
		expect(clicks).toBe(1);
	});

	it('restores the original structure by reference after a clean apply', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this important</a> page.',
			'Lea <a data-glyphlet-ref="1">esto importante</a> página.',
		);
		const anchor = fixture.segment.snapshot.inlineElements[0]?.element;
		const originalChildren = [...fixture.block.childNodes];
		const originalText = fixture.block.textContent ?? '';

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		fixture.builder.commitPlan(
			requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
		);

		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});

		expect(fixture.block.textContent).toBe(originalText);
		expect([...fixture.block.childNodes]).toEqual(originalChildren);
		expect(anchor.parentNode).toBe(fixture.block);
		expect(fixture.block.querySelector('a')).toBe(anchor);
		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'not-applied',
			unrestorableSegmentIds: [],
		});
	});

	it('rejects a second commit of the same segment', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);
		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		expect(fixture.builder.commitPlan(plan)).toEqual({ status: 'applied' });
		expect(fixture.builder.commitPlan(plan)).toEqual({
			status: 'rejected',
			reason: 'already-applied',
			detail: 'Segment has already been applied.',
		});
	});

	it('rejects the commit when an inline element left its captured parent', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);
		const anchor = fixture.segment.snapshot.inlineElements[0]?.element;

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		const otherList = fixture.doc.createElement('div');
		fixture.doc.body.appendChild(otherList);
		otherList.appendChild(anchor);

		const plan = fixture.builder.buildPlan(fixture.fragment, fixture.segment);

		expect(plan).toEqual({
			ok: false,
			outcome: {
				status: 'rejected',
				reason: 'stale-source',
				detail: 'Inline element left its captured parent.',
			},
		});
	});

	it('rejects the commit when the source element gained an untracked child', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);
		const anchor = fixture.segment.snapshot.inlineElements[0]?.element;
		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		const injected = fixture.doc.createElement('span');
		injected.textContent = 'site content';
		anchor.appendChild(injected);

		expect(fixture.builder.commitPlan(plan)).toEqual({
			status: 'rejected',
			reason: 'stale-source',
			detail: 'Source element contains untracked child nodes.',
		});
		expect(anchor.childNodes).toHaveLength(2);
	});

	it('keeps non-token fillers in place around the applied content', () => {
		const fixture = createStructuredFixture(
			'First words.<!-- framework marker --> <a href="/x">link text</a> tail.',
			'Primeras palabras. <a data-glyphlet-ref="1">enlace</a> final.',
		);
		const originalComment = [...fixture.block.childNodes].find(
			(node) => node.nodeType === Node.COMMENT_NODE,
		) as Comment | undefined;
		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		expect(fixture.builder.commitPlan(plan)).toEqual({ status: 'applied' });

		const comment = [...fixture.block.childNodes].find(
			(node) => node.nodeType === Node.COMMENT_NODE,
		) as Comment;
		expect(comment).toBe(originalComment);
		expect(comment.data).toBe(' framework marker ');

		const anchor = fixture.block.querySelector('a');
		const appliedText = appliedTextNode(fixture.block, 'Primeras palabras. ');
		const childNodes = [...fixture.block.childNodes];

		expect(childNodes.indexOf(appliedText)).toBeGreaterThanOrEqual(0);
		expect(childNodes.indexOf(comment)).toBeGreaterThan(childNodes.indexOf(appliedText));
		expect(childNodes.indexOf(anchor!)).toBeGreaterThan(childNodes.indexOf(comment));
		expect(fixture.block.textContent).toBe('Primeras palabras. enlace final.');

		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(fixture.block.textContent).toBe('First words. link text tail.');
		expect([...fixture.block.childNodes]).toContain(originalComment);
	});

	it('reuses a page-owned contentless element instead of cloning it', () => {
		const fixture = createStructuredFixture(
			'Before <a href="/x" data-widget="badge"></a> <a href="/y">visible link</a> after.',
			'Antes <a data-glyphlet-ref="1">enlace visible</a> después.',
		);
		const badge = [...fixture.block.querySelectorAll('a')].find(
			(element) => element.getAttribute('data-widget') === 'badge',
		);

		if (!badge) {
			throw new Error('Fixture is missing the contentless badge anchor.');
		}

		let clicks = 0;
		badge.addEventListener('click', () => {
			clicks += 1;
		});

		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		expect(fixture.builder.commitPlan(plan)).toEqual({ status: 'applied' });

		expect(fixture.block.querySelector('[data-widget="badge"]')).toBe(badge);
		expect(badge.getAttribute('href')).toBe('/x');
		expect(badge.parentNode).toBe(fixture.block);

		const appliedAnchor = fixture.block.querySelector('a[href="/y"]');
		const appliedText = appliedTextNode(fixture.block, 'Antes ');
		const childNodes = [...fixture.block.childNodes];

		expect(childNodes.indexOf(appliedText)).toBeGreaterThanOrEqual(0);
		expect(childNodes.indexOf(badge)).toBeGreaterThan(childNodes.indexOf(appliedText));
		expect(childNodes.indexOf(appliedAnchor!)).toBeGreaterThan(childNodes.indexOf(badge));
		expect(fixture.block.textContent).toBe('Antes  enlace visible después.');

		badge.dispatchEvent(new fixture.view.Event('click'));
		expect(clicks).toBe(1);
	});

	it('rejects a filler between two plain text nodes of the same payload run', () => {
		const fixture = createStructuredFixture(
			'First words.<!-- framework marker --> second words <a href="/x">link text</a> tail.',
			'Primeras palabras. segundas palabras <a data-glyphlet-ref="1">enlace</a> final.',
		);

		expect(fixture.builder.buildPlan(fixture.fragment, fixture.segment)).toEqual({
			ok: false,
			outcome: {
				status: 'rejected',
				reason: 'unsupported-source-shape',
				detail: 'Keepable content sits between two plain text nodes of the same payload run.',
			},
		});
	});

	it('rolls back all mutations when the commit fails midway', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);
		const originalChildren = [...fixture.block.childNodes];
		const originalText = fixture.block.textContent ?? '';
		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		const spy = vi.spyOn(fixture.block, 'insertBefore').mockImplementationOnce(() => {
			throw new Error('simulated DOM failure');
		});

		const outcome = fixture.builder.commitPlan(plan);
		spy.mockRestore();

		expect(outcome).toEqual({
			status: 'rejected',
			reason: 'invalid-output',
			detail: 'Commit failed: simulated DOM failure',
		});
		expect([...fixture.block.childNodes]).toEqual(originalChildren);
		expect(fixture.block.textContent).toBe(originalText);
	});

	it('restores nested element transactions deepest first with preserved identity', () => {
		const fixture = createStructuredFixture(
			'Keep <b>bold <i>nested</i> text</b> here.',
			'Guardar <b data-glyphlet-ref="1">negrita <i data-glyphlet-ref="2">anidada</i> texto</b> aquí.',
		);
		const bold = fixture.segment.snapshot.inlineElements.find(
			(entry) => entry.tagName === 'b',
		)?.element;
		const italic = fixture.segment.snapshot.inlineElements.find(
			(entry) => entry.tagName === 'i',
		)?.element;
		const originalChildren = [...fixture.block.childNodes];
		const originalText = fixture.block.textContent ?? '';

		if (!bold || !italic) {
			throw new Error('Fixture is missing inline elements.');
		}

		expect(
			fixture.builder.commitPlan(
				requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
			),
		).toEqual({
			status: 'applied',
		});

		expect(fixture.block.textContent).toBe('Guardar negrita anidada texto aquí.');
		expect(fixture.block.querySelector('b')).toBe(bold);
		expect(italic.parentElement).toBe(bold);

		expect(fixture.builder.restoreAllTransactions()).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});

		expect(fixture.block.textContent).toBe(originalText);
		expect([...fixture.block.childNodes]).toEqual(originalChildren);
		expect(bold.parentElement).toBe(fixture.block);
		expect(italic.parentElement).toBe(bold);
	});

	it('conflicts the transaction when the site edits an applied text node', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);

		fixture.builder.commitPlan(
			requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
		);

		const translated = appliedTextNode(fixture.block, 'Lea ');
		translated.data = 'Lea! ';

		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [],
		});
		expect(translated.data).toBe('Lea! ');
	});

	it.each(['element', 'fragment'] as const)(
		'preserves a removed source node moved by the site into another %s',
		(destination) => {
			const fixture = createStructuredFixture(
				'Read <a href="/page">this</a> page.',
				'Lea <a data-glyphlet-ref="1">esto</a> página.',
			);
			const original = fixture.block.firstChild as Text;
			fixture.builder.commitPlan(
				requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
			);

			const target =
				destination === 'element'
					? fixture.doc.createElement('aside')
					: fixture.doc.createDocumentFragment();
			if (destination === 'element') {
				fixture.doc.body.append(target);
			}
			target.append(original);

			const result = fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId);

			expect(result.status).toBe('conflicted');
			expect(original.parentNode).toBe(target);
			expect(target.textContent).toBe('Read ');
			expect(fixture.block.firstChild?.textContent).toBe('Lea ');
		},
	);

	it('does not restore a structured subtree adopted by another document', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);
		fixture.builder.commitPlan(
			requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
		);
		const destination = createTestDocument('');
		destination.body.append(destination.adoptNode(fixture.block));
		const translatedChildren = [...fixture.block.childNodes];

		const result = fixture.builder.restoreAllTransactions();

		expect(result.status).toBe('discarded');
		expect(result.unrestorableSegmentIds).toEqual([fixture.segment.segmentId]);
		expect([...fixture.block.childNodes]).toEqual(translatedChildren);
		expect(fixture.block.textContent).toBe('Lea esto página.');
		expect(fixture.builder.trackedParentCount()).toBe(0);
	});

	it('refuses to build a sibling plan after the recorded parent leaves its document', () => {
		const doc = createTestDocument(
			'<p><a href="/page">First sentence.</a><b>Second sentence.</b></p>',
		);
		const block = doc.querySelector('p') as Element;
		const segments = createSegmenter().segmentRoot(block);
		expect(segments).toHaveLength(2);
		const [first, second] = segments as [TranslationSegment, TranslationSegment];
		const builder = createStructuredBuilder(createTextApplicationEngine());
		const { sanitize } = createTranslationSanitizer(createRendererTestView(doc));
		const firstFragment = sanitize('<a data-glyphlet-ref="1">Primera frase.</a>', new Set(['1']));
		const secondFragment = sanitize('<b data-glyphlet-ref="1">Segunda frase.</b>', new Set(['1']));

		if (!firstFragment || !secondFragment) {
			throw new Error('Fixture fragments failed sanitization.');
		}

		expect(builder.commitPlan(requirePlan(builder.buildPlan(firstFragment, first)))).toEqual({
			status: 'applied',
		});
		const destination = createTestDocument('');
		destination.body.append(destination.adoptNode(block));

		expect(builder.buildPlan(secondFragment, second)).toMatchObject({
			ok: false,
			outcome: { status: 'rejected', reason: 'stale-source' },
		});
		expect(block.textContent).toBe('Primera frase.Second sentence.');
	});

	it('isolates conflicts between two segments of the same container', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">Some <b>bold words</b> first sentence. More text here <i>italic words</i> final sentence.</p></div>',
		);
		const root = doc.getElementById('root');
		const block = doc.getElementById('block');
		const view = doc.defaultView;

		if (!root || !block || !view) {
			throw new Error('Fixture document is incomplete.');
		}

		const segments = createSegmenter({ maxSegmentLength: 70 }).segmentRoot(root);
		const [first, second] = segments as TranslationSegment[];
		const builder = createStructuredBuilder(createTextApplicationEngine());
		const { sanitize } = createTranslationSanitizer(createRendererTestView(doc));
		const registryFor = (segment: TranslationSegment) =>
			new Set(segment.snapshot.inlineElements.map((entry) => entry.marker));

		if (!first || !second) {
			throw new Error('Expected two segments.');
		}

		expect(first.input.format).toBe('html');
		expect(second.input.format).toBe('html');

		const sharedNode = first.snapshot.textRanges[first.snapshot.textRanges.length - 1]?.node;
		expect(sharedNode).toBe(second.snapshot.textRanges[0]?.node);
		expect(sharedNode?.parentNode).toBe(block);

		const firstFragment = sanitize(
			'Algunas <b data-glyphlet-ref="1">palabras</b> primera frase.',
			registryFor(first),
		);
		const secondFragment = sanitize(
			' Más texto aquí <i data-glyphlet-ref="1">palabras</i> frase final.',
			registryFor(second),
		);

		if (!firstFragment || !secondFragment) {
			throw new Error('Fixture fragments failed sanitization.');
		}

		expect(builder.commitPlan(requirePlan(builder.buildPlan(firstFragment, first)))).toEqual({
			status: 'applied',
		});
		expect(builder.commitPlan(requirePlan(builder.buildPlan(secondFragment, second)))).toEqual({
			status: 'applied',
		});

		expect(sharedNode?.data).toBe('');

		const translatedFirst = appliedTextNode(block, 'Algunas ');
		translatedFirst.data = 'Algunas! ';

		expect(builder.restoreSegmentTransactions(second.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});

		expect(builder.restoreSegmentTransactions(first.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [],
		});
		expect(translatedFirst.data).toBe('Algunas! ');
	});

	it('consumes shared boundary nodes across chunks and restores them', () => {
		const doc = createTestDocument(
			'<div id="root"><p id="block">Some <b>bold words</b> first sentence. More text here <i>italic words</i> final sentence.</p></div>',
		);
		const root = doc.getElementById('root');
		const block = doc.getElementById('block');
		const view = doc.defaultView;

		if (!root || !block || !view) {
			throw new Error('Fixture document is incomplete.');
		}

		const segments = createSegmenter({ maxSegmentLength: 70 }).segmentRoot(root);
		const [first, second] = segments as TranslationSegment[];

		if (!first || !second) {
			throw new Error('Expected two segments.');
		}

		const textEngine = createTextApplicationEngine();
		const builder = createStructuredBuilder(textEngine);
		const { sanitize } = createTranslationSanitizer(createRendererTestView(doc));
		const registryFor = (segment: TranslationSegment) =>
			new Set(segment.snapshot.inlineElements.map((entry) => entry.marker));

		const originalText = block.textContent ?? '';

		const firstFragment = sanitize(
			'Algunas <b data-glyphlet-ref="1">palabras</b> primera frase.',
			registryFor(first),
		);
		const secondFragment = sanitize(
			' Más texto aquí <i data-glyphlet-ref="1">palabras</i> frase final.',
			registryFor(second),
		);

		if (!firstFragment || !secondFragment) {
			throw new Error('Fixture fragments failed sanitization.');
		}

		expect(builder.commitPlan(requirePlan(builder.buildPlan(secondFragment, second)))).toEqual({
			status: 'applied',
		});
		expect(builder.commitPlan(requirePlan(builder.buildPlan(firstFragment, first)))).toEqual({
			status: 'applied',
		});

		expect(block.textContent).toBe(
			'Algunas palabras primera frase. Más texto aquí palabras frase final.',
		);

		expect(textEngine.restoreAllTextSpans()).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(builder.restoreAllTransactions()).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});

		expect(block.textContent).toBe(originalText);
	});

	it('keeps applied content in the DOM and stops managing it after discard', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);
		const anchor = fixture.segment.snapshot.inlineElements[0]?.element;
		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		fixture.builder.commitPlan(plan);
		fixture.builder.discardSegment(fixture.segment.segmentId);

		expect(fixture.block.textContent).toBe('Lea esto página.');
		expect(fixture.block.querySelector('a')).toBe(anchor);

		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'not-applied',
			unrestorableSegmentIds: [],
		});
	});

	it('applies and restores a segment that is entirely one inline element', () => {
		const fixture = createStructuredFixture(
			'<strong>Entire paragraph is bold.</strong>',
			'<strong data-glyphlet-ref="1">Весь абзац жирный.</strong>',
		);
		const strong = fixture.segment.snapshot.inlineElements[0]?.element;
		const originalText = fixture.block.textContent ?? '';

		if (!strong) {
			throw new Error('Fixture is missing the strong element.');
		}

		expect(fixture.block.childNodes).toHaveLength(1);

		expect(
			fixture.builder.commitPlan(
				requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
			),
		).toEqual({
			status: 'applied',
		});

		expect(fixture.block.textContent).toBe('Весь абзац жирный.');
		expect(fixture.block.querySelector('strong')).toBe(strong);
		expect(fixture.builder.trackedParentCount()).toBe(2);

		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(fixture.block.textContent).toBe(originalText);
		expect(strong.parentElement).toBe(fixture.block);
		expect(fixture.builder.trackedParentCount()).toBe(0);
	});

	it('applies and restores a segment that is entirely nested inline markup', () => {
		const fixture = createStructuredFixture(
			'<b><i>Deeply nested text.</i></b>',
			'<b data-glyphlet-ref="1"><i data-glyphlet-ref="2">Глубоко вложенный текст.</i></b>',
		);
		const bold = fixture.segment.snapshot.inlineElements.find(
			(entry) => entry.tagName === 'b',
		)?.element;
		const italic = fixture.segment.snapshot.inlineElements.find(
			(entry) => entry.tagName === 'i',
		)?.element;
		const originalText = fixture.block.textContent ?? '';

		if (!bold || !italic) {
			throw new Error('Fixture is missing inline elements.');
		}

		expect(
			fixture.builder.commitPlan(
				requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
			),
		).toEqual({
			status: 'applied',
		});

		expect(fixture.block.textContent).toBe('Глубоко вложенный текст.');
		expect(italic.parentElement).toBe(bold);
		expect(bold.parentElement).toBe(fixture.block);

		expect(fixture.builder.restoreAllTransactions()).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(fixture.block.textContent).toBe(originalText);
		expect(italic.parentElement).toBe(bold);
		expect(bold.parentElement).toBe(fixture.block);
		expect(fixture.builder.trackedParentCount()).toBe(0);
	});

	it('releases parent records after a per-transaction conflict', () => {
		const fixture = createStructuredFixture(
			'Read <a href="/page">this</a> page.',
			'Lea <a data-glyphlet-ref="1">esto</a> página.',
		);

		fixture.builder.commitPlan(
			requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment)),
		);

		expect(fixture.builder.trackedParentCount()).toBe(2);

		appliedTextNode(fixture.block, 'Lea ').data = 'Lea! ';

		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'conflicted',
			unrestorableSegmentIds: [],
		});
		expect(fixture.builder.trackedParentCount()).toBe(0);
		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'not-applied',
			unrestorableSegmentIds: [],
		});
	});

	it('applies and restores whitespace-trimmed text inside an inline element', () => {
		const fixture = createStructuredFixture(
			'<a href="/x">\n\t\t\tSkip to content\t\t\t</a>',
			'<a data-glyphlet-ref="1">Перейти к контенту</a>',
		);
		const anchor = fixture.segment.snapshot.inlineElements[0]?.element;

		if (!anchor) {
			throw new Error('Fixture is missing the anchor.');
		}

		const plan = requirePlan(fixture.builder.buildPlan(fixture.fragment, fixture.segment));

		expect(fixture.builder.commitPlan(plan)).toEqual({ status: 'applied' });
		expect(anchor.textContent?.trim()).toBe('Перейти к контенту');

		expect(fixture.builder.restoreSegmentTransactions(fixture.segment.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(fixture.textEngine.restoreAllTextSpans()).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(anchor.textContent).toBe('\n\t\t\tSkip to content\t\t\t');
	});

	it('keeps contentless and excluded children of an inline element verbatim', () => {
		const badgeFixture = createStructuredFixture(
			'<a href="/x">Details<span role="img" title="Deprecated"></span></a>',
			'<a data-glyphlet-ref="1">Подробнее</a>',
		);
		const badgeAnchor = badgeFixture.segment.snapshot.inlineElements[0]?.element;

		if (!badgeAnchor) {
			throw new Error('Badge fixture is missing the anchor.');
		}

		const badgePlan = requirePlan(
			badgeFixture.builder.buildPlan(badgeFixture.fragment, badgeFixture.segment),
		);

		expect(badgeFixture.builder.commitPlan(badgePlan)).toEqual({ status: 'applied' });
		expect(badgeAnchor.textContent).toBe('Подробнее');
		expect(badgeAnchor.querySelectorAll('span[title="Deprecated"]')).toHaveLength(1);

		expect(badgeFixture.builder.restoreSegmentTransactions(badgeFixture.segment.segmentId)).toEqual(
			{
				status: 'restored',
				unrestorableSegmentIds: [],
			},
		);
		expect(badgeAnchor.textContent).toBe('Details');

		const iconFixture = createStructuredFixture(
			'<a href="/x"><span role="img" title="icon"></span>Details</a>',
			'<a data-glyphlet-ref="1">Подробнее</a>',
		);
		const iconAnchor = iconFixture.segment.snapshot.inlineElements[0]?.element;

		if (!iconAnchor) {
			throw new Error('Icon fixture is missing the anchor.');
		}

		const iconPlan = requirePlan(
			iconFixture.builder.buildPlan(iconFixture.fragment, iconFixture.segment),
		);

		expect(iconFixture.builder.commitPlan(iconPlan)).toEqual({ status: 'applied' });
		expect(iconAnchor.textContent).toBe('Подробнее');
		expect(iconAnchor.querySelectorAll('span[title="icon"]')).toHaveLength(1);

		expect(iconFixture.builder.restoreSegmentTransactions(iconFixture.segment.segmentId)).toEqual({
			status: 'restored',
			unrestorableSegmentIds: [],
		});
		expect(iconAnchor.textContent).toBe('Details');
	});

	it('rejects a contentless child interleaved between segment text nodes', () => {
		const fixture = createStructuredFixture(
			'<a href="/x">before<span role="img" title="x"></span>after</a>',
			'<a data-glyphlet-ref="1">до после</a>',
		);

		const result = fixture.builder.buildPlan(fixture.fragment, fixture.segment);

		expect(result.ok).toBe(false);

		if (!result.ok && result.outcome.status === 'rejected') {
			expect(result.outcome.detail).toContain('untracked child nodes');
		}
	});
});
