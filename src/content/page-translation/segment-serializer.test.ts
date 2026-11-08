// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { discoverTextRuns } from './dom-discovery';
import { buildSegmentInput, normalizeRun } from './segment-serializer';
import type { NormalizedRun } from './segment-serializer';
import { createTestDocument } from './testing';

function serializeBody(bodyHtml: string): NormalizedRun {
	const doc = createTestDocument(bodyHtml);
	const [run] = discoverTextRuns(doc.body);
	if (!run) {
		throw new Error(`fixture produced no runs: ${bodyHtml}`);
	}

	return normalizeRun(run);
}

describe('normalizeRun', () => {
	it('collapses whitespace across inline element boundaries', () => {
		const normalized = serializeBody('<p>Hello <strong> world</strong></p>');

		expect(normalized.normalizedText).toBe('Hello world');
	});

	it('keeps the collapsed space owned by the first source whitespace character', () => {
		const normalized = serializeBody('<p>Hello <strong> world</strong></p>');

		const firstToken = normalized.tokens[0];
		expect(firstToken?.kind).toBe('text');
		const spacePiece =
			firstToken?.kind === 'text'
				? firstToken.pieces.find((piece) => piece.text === ' ')
				: undefined;
		expect(spacePiece?.sourceStart).toBe(5);

		const innerToken = normalized.tokens[2];
		expect(innerToken?.kind).toBe('text');
		const innerHasSpacePiece =
			innerToken?.kind === 'text' ? innerToken.pieces.some((piece) => piece.text === ' ') : true;
		expect(innerHasSpacePiece).toBe(false);
	});

	it('does not collapse non-breaking spaces', () => {
		const normalized = serializeBody('<p>A&nbsp;&nbsp;B</p>');

		expect(normalized.normalizedText).toBe('A\u00A0\u00A0B');
	});

	it('preserves all whitespace inside pre-like contexts', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		p.style.whiteSpace = 'pre';
		p.append('A  B\n\tC  ');
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);

		expect(normalized.normalizedText).toBe('A  B\n\tC  ');
	});

	it('keeps newlines but removes spaces adjacent to them in pre-line contexts', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		p.style.whiteSpace = 'pre-line';
		p.append('A  \n  B\nC');
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);

		expect(normalized.normalizedText).toBe('A\nB\nC');
	});

	it('removes a collapsed space preceding a segment break in another token', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		p.append('A ');
		const span = doc.createElement('span');
		span.style.whiteSpace = 'pre-line';
		span.append('\n B');
		p.append(span);
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);

		expect(normalized.normalizedText).toBe('A\nB');
	});

	it('preserves leading and trailing segment breaks in pre-line contexts', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		p.style.whiteSpace = 'pre-line';
		p.append('\n  First line  \n');
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);

		expect(normalized.normalizedText).toBe('\nFirst line\n');
	});

	it('preserves segment breaks at run edges inside inline wrappers', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		const b = doc.createElement('b');
		b.style.whiteSpace = 'pre-line';
		b.append('\nFirst line\n');
		p.append(b);
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);
		const input = buildSegmentInput(normalized.tokens);

		expect(normalized.normalizedText).toBe('\nFirst line\n');
		expect(input.payload).toBe('<b data-glyphlet-ref="1">\nFirst line\n</b>');
	});

	it('trims collapsible edges but stops at a non-breaking space', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		p.append('  \u00A0word  ');
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);

		expect(normalized.normalizedText).toBe('\u00A0word');
	});

	it('trims collapsible edges through inline wrappers', () => {
		const normalized = serializeBody('<p><strong>  Hello  </strong></p>');

		expect(normalized.normalizedText).toBe('Hello');
	});

	it('removes empty inline pairs left after normalization', () => {
		const normalized = serializeBody('<p>A <strong>   </strong> B</p>');

		const kinds = normalized.tokens.map((token) => token.kind);
		expect(kinds).toEqual(['text', 'text']);
		expect(normalized.normalizedText).toBe('A B');
	});

	it('keeps pairs that contain non-empty nested inline pairs', () => {
		const normalized = serializeBody('<p>A <strong><b>x</b></strong> B</p>');

		expect(normalized.tokens.map((token) => token.kind)).toEqual([
			'text',
			'inline-open',
			'inline-open',
			'text',
			'inline-close',
			'inline-close',
			'text',
		]);
	});
});

describe('buildSegmentInput', () => {
	it('serializes plain text without HTML escaping', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		p.append('<script>alert(1)</script>');
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);
		const input = buildSegmentInput(normalized.tokens);

		expect(input.format).toBe('text');
		expect(input.payload).toBe('<script>alert(1)</script>');
		expect(input.inlineElements).toEqual([]);
	});

	it('escapes text content in the html format', () => {
		const doc = createTestDocument('');
		const p = doc.createElement('p');
		const b = doc.createElement('b');
		b.append('x & <y> "z"');
		p.append('a < b ', b, ' c > d');
		doc.body.append(p);

		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);
		const input = buildSegmentInput(normalized.tokens);

		expect(input.format).toBe('html');
		expect(input.payload).toBe(
			'a &lt; b <b data-glyphlet-ref="1">x &amp; &lt;y&gt; &quot;z&quot;</b> c &gt; d',
		);
	});

	it('strips every source attribute from serialized inline elements', () => {
		const normalized = serializeBody(
			'<p><a href="https://example.com" class="link" style="color: red" onclick="evil()" target="_blank" rel="noopener">link</a></p>',
		);
		const input = buildSegmentInput(normalized.tokens);

		expect(input.format).toBe('html');
		expect(input.payload).toBe('<a data-glyphlet-ref="1">link</a>');
		expect(input.payload).not.toContain('href');
		expect(input.payload).not.toContain('class');
		expect(input.payload).not.toContain('style');
		expect(input.payload).not.toContain('onclick');
		expect(input.payload).not.toContain('target');
		expect(input.payload).not.toContain('rel=');
	});

	it('assigns unique sequential markers per segment', () => {
		const normalized = serializeBody('<p>A <b>one</b> B <i>two</i> C <b>three</b></p>');
		const input = buildSegmentInput(normalized.tokens);

		expect(input.inlineElements.map((entry) => [entry.tagName, entry.marker])).toEqual([
			['b', '1'],
			['i', '2'],
			['b', '3'],
		]);
	});

	it('drops the pair of an invisible anchor that has no visible content', () => {
		const doc = createTestDocument('<p>A <a href="/x" style="visibility: hidden">gone</a> B</p>');
		const [run] = discoverTextRuns(doc.body);
		const normalized = normalizeRun(run as NonNullable<typeof run>);
		const input = buildSegmentInput(normalized.tokens);

		expect(input.format).toBe('text');
		expect(input.payload).toBe('A B');
	});

	it('keeps a pair whose preserved Unicode whitespace renders visibly', () => {
		const normalized = serializeBody('<p>A <strong>\u00A0</strong> B</p>');
		const input = buildSegmentInput(normalized.tokens);

		expect(input.format).toBe('html');
		expect(input.payload).toBe('A <strong data-glyphlet-ref="1">\u00A0</strong> B');
	});
});
