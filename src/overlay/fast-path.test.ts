import { describe, expect, it } from 'vitest';

import {
	findExactKeepWord,
	findExactSegmentRule,
	replaceSingleHtmlTextPart,
	visibleTextOfHtmlSegment,
} from './fast-path';
import { composeSnapshot } from './snapshot';
import { createTestRule } from './testing';
import type { OverlayRule, OverlaySnapshot } from './types';

const PAIR = { sourceLanguage: 'en', targetLanguage: 'ru' };

function snapshotWith(...rules: OverlayRule[]) {
	return composeSnapshot({ builtins: rules, userRules: [], revision: 1 });
}

function lookup(text: string, snapshot: OverlaySnapshot) {
	return findExactSegmentRule({ text, snapshot, pair: PAIR });
}

describe('findExactSegmentRule', () => {
	it('hits a rule whose source is the whole segment', () => {
		const snapshot = snapshotWith(
			createTestRule('skip', 'Skip', 'Пропустить', { origin: 'builtin' }),
		);

		expect(lookup('Skip', snapshot)?.target).toBe('Пропустить');
	});

	it('hits through the whitespace and the casing the segment carries', () => {
		const snapshot = snapshotWith(
			createTestRule('skip', 'Skip', 'Пропустить', { origin: 'builtin' }),
		);

		expect(lookup('  SKIP  ', snapshot)?.id).toBe('skip');
	});

	it('misses a segment that only contains the rule', () => {
		const snapshot = snapshotWith(
			createTestRule('skip', 'Skip', 'Пропустить', { origin: 'builtin' }),
		);

		expect(lookup('Skip this intro', snapshot)).toBeNull();
	});

	it('misses without any rules', () => {
		expect(
			lookup('Skip', composeSnapshot({ builtins: [], userRules: [], revision: 0 })),
		).toBeNull();
	});

	it('misses on a whitespace-only segment', () => {
		const snapshot = snapshotWith(createTestRule('blank', ' ', 'X'));

		expect(lookup('   ', snapshot)).toBeNull();
	});

	it('keeps a case-sensitive rule exact', () => {
		const snapshot = snapshotWith(
			createTestRule('brand', 'Glyphlet', 'Глифлет', { caseSensitive: true, origin: 'builtin' }),
		);

		expect(lookup('GLYPHLET', snapshot)).toBeNull();
		expect(lookup('Glyphlet', snapshot)?.id).toBe('brand');
	});

	it('prefers the user override of the same phrase', () => {
		const snapshot = composeSnapshot({
			builtins: [createTestRule('builtin', 'Skip', 'Пропустить', { origin: 'builtin' })],
			userRules: [createTestRule('user', 'Skip', 'Пропустить шаги', { origin: 'user' })],
			revision: 3,
		});

		expect(lookup('Skip', snapshot)?.id).toBe('user');
	});

	it('breaks a tie by priority and then by id', () => {
		const snapshot = snapshotWith(
			createTestRule('a-low', 'Skip', 'A', { origin: 'builtin', priority: 1 }),
			createTestRule('b-high', 'skip', 'B', { origin: 'builtin', priority: 9 }),
			createTestRule('c-high', 'sKiP', 'C', { origin: 'builtin', priority: 9 }),
		);

		expect(lookup('Skip', snapshot)?.id).toBe('b-high');
	});

	it('ignores a disabled rule', () => {
		const snapshot = snapshotWith(
			createTestRule('off', 'Skip', 'X', { enabled: false }),
			createTestRule('on', 'skip', 'Y'),
		);

		expect(lookup('Skip', snapshot)?.id).toBe('on');
	});

	it('stays inside the resolved pair', () => {
		const snapshot = snapshotWith(createTestRule('other', 'Skip', 'X', { targetLanguage: 'de' }));

		expect(lookup('Skip', snapshot)).toBeNull();
	});

	it('does not stretch a bare tag over a regional one', () => {
		const snapshot = snapshotWith(
			createTestRule('en-us', 'Skip', 'X', { sourceLanguage: 'en-US' }),
		);

		expect(lookup('Skip', snapshot)).toBeNull();
	});
});

describe('global keep-word helpers', () => {
	const snapshot = composeSnapshot({
		builtins: [],
		userRules: [],
		keepWords: [{ id: 'keep-1', word: 'Glyphlet', normalizedWord: 'glyphlet', enabled: true }],
		revision: 1,
	});

	it('matches a complete segment case-insensitively and ignores languages', () => {
		expect(findExactKeepWord('  GLYPHLET  ', snapshot)?.id).toBe('keep-1');
		expect(findExactKeepWord('Translate Glyphlet', snapshot)).toBeNull();
	});

	it('reads visible text from validated marked segments and preserves their markup', () => {
		const source = '<a data-glyphlet-ref="1">Glyphlet</a>';

		expect(visibleTextOfHtmlSegment(source)).toBe('Glyphlet');
		expect(replaceSingleHtmlTextPart(source, 'Глифлет')).toBe(
			'<a data-glyphlet-ref="1">Глифлет</a>',
		);
	});

	it('refuses to move a replacement across several visible text parts', () => {
		const source = '<b data-glyphlet-ref="1">Glyph</b><i data-glyphlet-ref="2">let</i>';

		expect(visibleTextOfHtmlSegment(source)).toBe('Glyphlet');
		expect(replaceSingleHtmlTextPart(source, 'Глифлет')).toBeNull();
	});
});
