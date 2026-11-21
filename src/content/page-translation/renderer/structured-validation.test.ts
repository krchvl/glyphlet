// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { REFERENCE_MARKER_ATTRIBUTE } from '../element-policy';
import { createSegmentFixture } from './testing';
import { createTranslationSanitizer } from './sanitizer';
import { validateSanitizedFragment } from './structured-validation';

function sanitizeEngineOutput(
	segmentFixture: ReturnType<typeof createSegmentFixture>,
	html: string,
) {
	const { segment, view } = segmentFixture;
	const { sanitize } = createTranslationSanitizer(view);
	const registry = new Set(segment.snapshot.inlineElements.map((entry) => entry.marker));
	const fragment = sanitize(html, registry);

	expect(fragment).not.toBeNull();
	return fragment as DocumentFragment;
}

describe('validateSanitizedFragment', () => {
	it('accepts a faithful engine round-trip with markers, nesting, and text', () => {
		const fixture = createSegmentFixture('Keep <b>bold <i>nested</i> text</b> here.');
		const fragment = sanitizeEngineOutput(
			fixture,
			'Save <b data-glyphlet-ref="1">bold <i data-glyphlet-ref="2">nested</i> text</b> now.',
		);

		expect(validateSanitizedFragment(fragment, fixture.segment)).toEqual({ valid: true });
	});

	it('rejects empty and whitespace-only output', () => {
		const fixture = createSegmentFixture('Just text.');
		const empty = sanitizeEngineOutput(fixture, '');
		const whitespace = sanitizeEngineOutput(fixture, '   ');

		expect(validateSanitizedFragment(empty, fixture.segment).valid).toBe(false);
		expect(validateSanitizedFragment(whitespace, fixture.segment).valid).toBe(false);
	});

	it('rejects a registry marker that is missing from the output', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this important</a> page.');
		const fragment = sanitizeEngineOutput(fixture, 'Lea <a data-glyphlet-ref="1">esto</a> página.');

		fragment.querySelector('a')?.removeAttribute(REFERENCE_MARKER_ATTRIBUTE);

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('exactly one reference marker');
	});

	it('rejects a marker element whose content the engine dropped', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this important</a> page.');
		const fragment = sanitizeEngineOutput(fixture, 'Lea <a data-glyphlet-ref="1"></a> página.');

		const result = validateSanitizedFragment(fragment, fixture.segment);

		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('no text content');
	});

	it('rejects output where a marked element disappeared entirely', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this important</a> page.');
		const fragment = sanitizeEngineOutput(fixture, 'Lea esta página importante.');

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('missing');
	});

	it('rejects a duplicated marker produced by reopened tags', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this important</a> page.');
		const fragment = sanitizeEngineOutput(
			fixture,
			'<a data-glyphlet-ref="1">Lea</a> <a data-glyphlet-ref="1">esto</a> página.',
		);

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('more than once');
	});

	it('rejects an unknown marker value', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this</a> page.');
		const fragment = sanitizeEngineOutput(fixture, '<a data-glyphlet-ref="1">Lea</a> página.');

		fragment.querySelector('a')?.setAttribute(REFERENCE_MARKER_ATTRIBUTE, '99');

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('does not belong');
	});

	it('rejects a marker that changed the source tag name', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this</a> page.');
		const fragment = sanitizeEngineOutput(fixture, '<b data-glyphlet-ref="1">Lea</b> página.');

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('changed the source tag name');
	});

	it('rejects a marker moved under an incompatible marked ancestor', () => {
		const fixture = createSegmentFixture('Keep <b>bold <i>nested</i> text</b> here.');
		const fragment = sanitizeEngineOutput(
			fixture,
			'<i data-glyphlet-ref="2">nested</i> <b data-glyphlet-ref="1">bold text</b> aquí.',
		);

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('incompatible ancestor');
	});

	it('rejects elements that lost their marker and became unmarked', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this</a> page.');
		const fragment = sanitizeEngineOutput(fixture, '<a>Lea</a> página.');

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('exactly one reference marker');
	});

	it('rejects elements carrying attributes beyond the marker', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this</a> page.');
		const fragment = sanitizeEngineOutput(fixture, '<a data-glyphlet-ref="1">Lea</a> página.');

		fragment.querySelector('a')?.setAttribute('href', 'https://evil.example');

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('exactly one reference marker');
	});

	it('rejects elements outside the inline allowlist', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this</a> page.');
		const fragment = sanitizeEngineOutput(fixture, '<a data-glyphlet-ref="1">Lea</a> página.');

		const anchor = fragment.querySelector('a');
		const foreign = fixture.doc.createElement('section');
		foreign.setAttribute(REFERENCE_MARKER_ATTRIBUTE, '1');
		foreign.textContent = 'Lea';
		anchor?.replaceWith(foreign);

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('outside the inline allowlist');
	});

	it('rejects comment nodes in the sanitized output', () => {
		const fixture = createSegmentFixture('Read <a href="/x">this</a> page.');
		const fragment = sanitizeEngineOutput(fixture, '<a data-glyphlet-ref="1">Lea</a> página.');

		fragment.insertBefore(fixture.doc.createComment('framework marker'), fragment.firstChild);

		const result = validateSanitizedFragment(fragment, fixture.segment);
		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('non-text node');
	});

	it('rejects output whose nesting exceeds the supported depth instead of overflowing', () => {
		const fixture = createSegmentFixture('Keep bold text here.');
		const depth = 100;
		const opening = Array.from(
			{ length: depth },
			(_, index) => `<b data-glyphlet-ref="${index + 1}">`,
		).join('');
		const closing = '</b>'.repeat(depth);
		const fragment = sanitizeEngineOutput(fixture, `${opening}bold${closing}`);

		const result = validateSanitizedFragment(fragment, fixture.segment);

		expect(result.valid).toBe(false);
		expect(result.valid === false && result.detail).toContain('exceeds the supported depth');
	});
});
