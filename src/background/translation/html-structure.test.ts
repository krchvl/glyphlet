import { describe, expect, it } from 'vitest';

import { verifyHtmlStructure } from './html-structure';

const SOURCE = 'Read <a data-glyphlet-ref="1">this</a> and <b data-glyphlet-ref="2">that</b>.';

describe('verifyHtmlStructure', () => {
	it('accepts changed text with the same tags, attributes and nesting', () => {
		const result = verifyHtmlStructure(
			SOURCE,
			'Lea <a data-glyphlet-ref="1">esto</a> y <b data-glyphlet-ref="2">aquello</b>.',
		);

		expect(result).toEqual({ valid: true });
	});

	it('accepts a fragment without elements', () => {
		expect(verifyHtmlStructure('Plain text.', 'Texto llano.')).toEqual({ valid: true });
	});

	it('rejects a dropped element', () => {
		const result = verifyHtmlStructure(SOURCE, 'Lea <a data-glyphlet-ref="1">esto</a> y aquello.');

		expect(result.valid).toBe(false);
	});

	it('rejects a duplicated marker', () => {
		const result = verifyHtmlStructure(
			SOURCE,
			'Lea <a data-glyphlet-ref="1">esto</a> y <b data-glyphlet-ref="2">aquello</b> ' +
				'<b data-glyphlet-ref="2">otra</b>.',
		);

		expect(result.valid).toBe(false);
	});

	it('rejects reordered elements', () => {
		const result = verifyHtmlStructure(
			SOURCE,
			'Lea <b data-glyphlet-ref="2">aquello</b> y <a data-glyphlet-ref="1">esto</a>.',
		);

		expect(result.valid).toBe(false);
	});

	it('rejects changed nesting', () => {
		const expected = '<b data-glyphlet-ref="1">bold <i data-glyphlet-ref="2">inner</i></b>';
		const actual = '<b data-glyphlet-ref="1">negrita</b> <i data-glyphlet-ref="2">interior</i>';

		expect(verifyHtmlStructure(expected, actual).valid).toBe(false);
	});

	it('rejects changed attributes', () => {
		const result = verifyHtmlStructure(
			'<a data-glyphlet-ref="1" href="#">link</a>',
			'<a data-glyphlet-ref="1">enlace</a>',
		);

		expect(result.valid).toBe(false);
	});

	it('rejects a changed marker number', () => {
		const result = verifyHtmlStructure(
			'<b data-glyphlet-ref="1">bold</b>',
			'<b data-glyphlet-ref="2">negrita</b>',
		);

		expect(result.valid).toBe(false);
	});

	it('ignores escaped angle brackets in text', () => {
		const result = verifyHtmlStructure(
			'Use &lt;b&gt; <b data-glyphlet-ref="1">here</b>.',
			'Usa &lt;b&gt; <b data-glyphlet-ref="1">aquí</b>.',
		);

		expect(result).toEqual({ valid: true });
	});

	it('rejects malformed markup', () => {
		expect(verifyHtmlStructure('<b data-glyphlet-ref="1">bold', 'negrita').valid).toBe(false);
		expect(verifyHtmlStructure('</b>', 'negrita').valid).toBe(false);
		expect(verifyHtmlStructure(SOURCE, '<b data-glyphlet-ref="1">x</b>').valid).toBe(false);
	});
});
