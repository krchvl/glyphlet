// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { createTestDocument } from '@/content/page-translation/testing';

import {
	countMatches,
	escapeCssIdentifier,
	generateSelector,
	generateSelectorCandidates,
	generateSimilarSelectors,
} from './selector-generator';

describe('escapeCssIdentifier', () => {
	it('escapes characters that cannot appear in a bare identifier', () => {
		expect(escapeCssIdentifier('a b')).toBe('a\\ b');
		expect(escapeCssIdentifier('2col')).toBe('\\32 col');
	});
});

describe('generateSelectorCandidates', () => {
	it('prefers a stable id', () => {
		const document = createTestDocument('<main><div id="comments">Comments</div></main>');
		const element = document.getElementById('comments') as Element;

		expect(generateSelector(element)).toEqual({
			selector: '#comments',
			strategy: 'id',
			matches: 1,
		});
	});

	it('rejects generated-looking ids and falls back to an attribute', () => {
		const document = createTestDocument(
			'<div id=":r1a:" data-testid="comments" role="complementary">Comments</div><div id="9f2a1c3b">Hex</div>',
		);
		const element = document.querySelector('[data-testid="comments"]') as Element;
		const candidates = generateSelectorCandidates(element);

		expect(candidates.map((candidate) => candidate.strategy)).not.toContain('id');
		expect(generateSelector(element)?.selector).toBe('div[data-testid="comments"]');
		expect(generateSelector(document.getElementById('9f2a1c3b') as Element)?.strategy).not.toBe(
			'id',
		);
	});

	it('anchors a positional path at the nearest stable ancestor id', () => {
		const document = createTestDocument(
			'<div id="page"><section><p>One</p><p>Two</p><p>Three</p></section></div>',
		);
		const element = document.querySelectorAll('p')[1] as Element;

		expect(generateSelector(element)).toEqual({
			selector: '#page > section > p:nth-of-type(2)',
			strategy: 'anchored-path',
			matches: 1,
		});
	});

	it('falls back to a positional path from body when nothing is stable', () => {
		const document = createTestDocument('<div><div><p>Only</p></div></div>');
		const element = document.querySelector('p') as Element;
		const candidate = generateSelector(element);

		expect(candidate?.strategy).toBe('positional-path');
		expect(candidate?.selector).toBe('body > div > div > p');
		expect(candidate?.matches).toBe(1);
	});

	it('does not mark an id used by several elements as unique', () => {
		const document = createTestDocument(
			'<div id="dup">A</div><div id="dup" data-component="second">B</div>',
		);
		const element = document.querySelector('[data-component="second"]') as Element;

		expect(generateSelector(element)?.selector).toBe('div[data-component="second"]');
	});

	it('escapes attribute values that contain quotes', () => {
		const document = createTestDocument('<div aria-label="Say &quot;hi&quot;">Text</div>');
		const element = document.querySelector('div') as Element;
		const selector = generateSelector(element)?.selector ?? '';

		expect(countMatches(document, selector)).toBe(1);
		expect(document.querySelector(selector)).toBe(element);
	});
});

describe('generateSimilarSelectors', () => {
	it('returns a selector covering every sibling template match', () => {
		const document = createTestDocument(
			'<ul id="feed"><li>One</li><li>Two</li><li>Three</li></ul>',
		);
		const element = document.querySelectorAll('li')[1] as Element;
		const similar = generateSimilarSelectors(element);

		expect(similar.map((candidate) => candidate.selector)).toContain('#feed > li');
		expect(similar.find((candidate) => candidate.selector === '#feed > li')?.matches).toBe(3);
	});

	it('offers an attribute scope for repeated widgets', () => {
		const document = createTestDocument(
			'<div data-widget="card">A</div><div data-widget="card">B</div>',
		);
		const element = document.querySelector('[data-widget="card"]') as Element;

		expect(generateSimilarSelectors(element).map((candidate) => candidate.selector)).toContain(
			'div[data-widget="card"]',
		);
	});

	it('returns nothing when the element has no look-alikes', () => {
		const document = createTestDocument('<main id="app"><p>Only</p></main>');
		const element = document.querySelector('p') as Element;

		expect(generateSimilarSelectors(element)).toEqual([]);
	});
});
