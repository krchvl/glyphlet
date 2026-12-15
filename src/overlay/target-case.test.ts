import { describe, expect, it } from 'vitest';

import { renderOverlayTarget, sourceCasePattern } from './target-case';
import { createTestRule } from './testing';

function render(source: string, target: string, matched: string): string {
	return renderOverlayTarget(
		createTestRule('r', source, target, { targetCase: 'match_source' }),
		matched,
	);
}

describe('renderOverlayTarget', () => {
	it('keeps the rule target as written when the case is fixed', () => {
		const rule = createTestRule('r', 'Skip', 'Пропустить', { targetCase: 'fixed' });

		expect(renderOverlayTarget(rule, 'SKIP')).toBe('Пропустить');
	});

	it('follows a segment written in caps', () => {
		expect(render('skip', 'пропустить', 'SKIP')).toBe('ПРОПУСТИТЬ');
	});

	it('follows a sentence-initial capital', () => {
		expect(render('skip', 'пропустить', 'Skip')).toBe('Пропустить');
	});

	it('leaves a lower case term alone', () => {
		expect(render('skip', 'пропустить', 'skip')).toBe('пропустить');
	});

	it('leaves mixed case alone rather than guessing', () => {
		expect(render('skip', 'пропустить', 'SkIp')).toBe('пропустить');
	});

	it('ignores punctuation around the term', () => {
		expect(sourceCasePattern('"SKIP"')).toBe('upper');
		expect(render('skip', 'пропустить', '"Skip."')).toBe('Пропустить');
	});

	it('leaves a term without any cased character alone', () => {
		expect(sourceCasePattern('42 \u2192')).toBe('as_is');
		expect(render('42', 'X Y', '42')).toBe('X Y');
	});

	it('capitalizes past a leading symbol without splitting it', () => {
		expect(render('go', '\u{1f600}go', 'GO')).toBe('\u{1f600}GO');
		expect(render('go', '\u{1f600}go', 'Go')).toBe('\u{1f600}Go');
	});
});

describe('sourceCasePattern', () => {
	it('finds nothing to follow in an empty string', () => {
		expect(sourceCasePattern('')).toBe('as_is');
	});
});
