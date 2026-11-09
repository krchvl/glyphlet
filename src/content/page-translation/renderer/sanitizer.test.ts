// @vitest-environment jsdom
import type { WindowLike } from 'dompurify';
import { describe, expect, it } from 'vitest';

import { REFERENCE_MARKER_ATTRIBUTE } from '../element-policy';
import { createTestDocument } from '../testing';
import { createTranslationSanitizer } from './sanitizer';

function testView(doc: Document): WindowLike {
	return doc.defaultView as unknown as WindowLike;
}

function markers(...values: string[]): ReadonlySet<string> {
	return new Set(values);
}

function elementLabels(fragment: DocumentFragment): string[] {
	return [...fragment.querySelectorAll('*')].map((element) => element.localName);
}

describe('createTranslationSanitizer', () => {
	it('keeps a registered marker on an allowlisted tag through forceKeepAttr', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize('<b data-glyphlet-ref="7">bold</b>', markers('7'));

		expect(fragment).not.toBeNull();
		const bold = fragment?.querySelector('b');
		expect(bold?.getAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe('7');
		expect(bold?.textContent).toBe('bold');
	});

	it('strips the marker when the value is not in the current registry', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize('<b data-glyphlet-ref="9">bold</b>', markers('1', '2'));

		const bold = fragment?.querySelector('b');
		expect(bold).not.toBeNull();
		expect(bold?.hasAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe(false);
		expect(bold?.textContent).toBe('bold');
	});

	it('strips the marker on tags outside the inline allowlist', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize('<div data-glyphlet-ref="1">text</div>', markers('1'));

		expect(elementLabels(fragment as DocumentFragment)).toEqual([]);
		expect(fragment?.textContent).toBe('text');
	});

	it('removes every source-controlled attribute and keeps only the marker', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize(
			'<a data-glyphlet-ref="1" href="https://evil.example/x" style="color:red" ' +
				'class="link" data-extra="1" onclick="steal()" target="_blank">link</a>',
			markers('1'),
		);

		const anchor = fragment?.querySelector('a');
		expect(anchor).not.toBeNull();
		expect(anchor?.attributes).toHaveLength(1);
		expect(anchor?.getAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe('1');
		expect(anchor?.textContent).toBe('link');
	});

	it('drops script elements together with their content', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize(
			'<script>alert(1)</script><b data-glyphlet-ref="1">safe</b>',
			markers('1'),
		);

		expect(fragment?.querySelector('script')).toBeNull();
		expect(fragment?.textContent).not.toContain('alert(1)');
		expect(fragment?.querySelector('b')?.textContent).toBe('safe');
	});

	it('returns a fragment parsed into an inert internal document', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize('<b data-glyphlet-ref="1">x</b>', markers('1'));

		expect(fragment).not.toBeNull();
		expect(fragment?.ownerDocument).not.toBe(doc);
	});

	it('preserves nested markers and their relative structure', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize(
			'<b data-glyphlet-ref="1">bold <i data-glyphlet-ref="2">nested</i> tail</b>',
			markers('1', '2'),
		);

		const bold = fragment?.querySelector('b');
		const italic = bold?.querySelector('i');
		expect(bold?.getAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe('1');
		expect(italic?.getAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe('2');
		expect(italic?.parentElement).toBe(bold);
	});

	it('strips markers that disappear from the registry between calls', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const first = sanitize('<b data-glyphlet-ref="2">x</b>', markers('2'));
		expect(first?.querySelector('b')?.getAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe('2');

		const second = sanitize('<b data-glyphlet-ref="2">x</b>', markers('1'));
		expect(second?.querySelector('b')?.hasAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe(false);
	});

	it('removes unknown custom elements even when they carry a registered marker', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize(
			'<custom-widget data-glyphlet-ref="1">inner</custom-widget><u data-glyphlet-ref="2">kept</u>',
			markers('1', '2'),
		);

		expect(elementLabels(fragment as DocumentFragment)).toEqual(['u']);
		expect(fragment?.textContent).toContain('inner');
	});

	it('keeps whitespace-only input as a text node and drops empty input', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		expect(sanitize('', markers('1'))?.childNodes).toHaveLength(0);

		const whitespace = sanitize('   ', markers('1'));
		expect(whitespace?.childNodes).toHaveLength(1);
		expect(whitespace?.textContent).toBe('   ');
	});

	it('keeps the marker value byte-exact', () => {
		const doc = createTestDocument('');
		const { sanitize } = createTranslationSanitizer(testView(doc));

		const fragment = sanitize('<sub data-glyphlet-ref="042">x</sub>', markers('042'));

		expect(fragment?.querySelector('sub')?.getAttribute(REFERENCE_MARKER_ATTRIBUTE)).toBe('042');
	});
});
