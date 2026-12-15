import { describe, expect, it } from 'vitest';

import { composePivotSentenceRanges } from './pivot-ranges';
import { sentenceRanges } from './testing';
import type { EngineSentenceRange } from './mapping';

const decoder = new TextDecoder();

function textOfRange(text: string, range: { begin: number; end: number }): string {
	return decoder.decode(new TextEncoder().encode(text).slice(range.begin, range.end));
}

describe('composePivotSentenceRanges', () => {
	it('joins two legs when every sentence corresponds one to one', () => {
		const source = 'Привіт. Світ.';
		const intermediate = 'Hello. World.';
		const target = 'Hola. Mundo.';

		const ranges = composePivotSentenceRanges(
			source,
			intermediate,
			target,
			sentenceRanges(['Привіт. ', 'Світ.'], ['Hello. ', 'World.']),
			sentenceRanges(['Hello. ', 'World.'], ['Hola. ', 'Mundo.']),
			false,
		);

		expect(ranges).toHaveLength(2);
		expect(textOfRange(source, ranges[0]!.source)).toBe('Привіт. ');
		expect(textOfRange(target, ranges[0]!.target)).toBe('Hola. ');
		expect(textOfRange(source, ranges[1]!.source)).toBe('Світ.');
		expect(textOfRange(target, ranges[1]!.target)).toBe('Mundo.');
	});

	it('returns no ranges when a leg overlay changed one of the aligned texts', () => {
		const ranges = composePivotSentenceRanges(
			'Hello.',
			'Привет.',
			'Hola.',
			sentenceRanges(['Hello.'], ['Привет.']),
			sentenceRanges(['Привет.'], ['Hola.']),
			true,
		);

		expect(ranges).toEqual([]);
	});

	it('skips a sentence without an exact second-leg counterpart', () => {
		const source = 'One. Two.';
		const intermediate = 'Uno. Dos.';
		const target = 'Um. Dois.';

		const ranges = composePivotSentenceRanges(
			source,
			intermediate,
			target,
			sentenceRanges(['One. ', 'Two.'], ['Uno. ', 'Dos.']),
			sentenceRanges(['Uno. Dos.'], ['Um. Dois.']),
			false,
		);

		expect(ranges).toEqual([]);
	});

	it('skips a sentence when several second-leg sentences share its intermediate span', () => {
		const source = 'One.';
		const intermediate = 'Uno.';
		const target = 'Uno. Uno.';
		const ambiguous: EngineSentenceRange[] = [
			{
				source: { begin: 0, end: 4 },
				target: { begin: 0, end: 4 },
			},
			{
				source: { begin: 0, end: 4 },
				target: { begin: 5, end: 9 },
			},
		];

		const ranges = composePivotSentenceRanges(
			source,
			intermediate,
			target,
			sentenceRanges(['One.'], ['Uno.']),
			ambiguous,
			false,
		);

		expect(ranges).toEqual([]);
	});

	it('keeps only the ordered prefix when later sentences are out of order', () => {
		const source = 'One. Two.';
		const intermediate = 'Uno. Dos.';
		const target = 'Um. Dois.';
		const firstLeg = sentenceRanges(['One. ', 'Two.'], ['Uno. ', 'Dos.']);
		const secondLeg = sentenceRanges(['Uno. ', 'Dos.'], ['Um. ', 'Dois.']);

		const reversed = [...secondLeg].reverse();
		const ranges = composePivotSentenceRanges(
			source,
			intermediate,
			target,
			firstLeg,
			reversed,
			false,
		);

		expect(ranges).toEqual([]);
	});

	it('returns no ranges for an empty leg list', () => {
		const ranges = composePivotSentenceRanges(
			'One.',
			'Uno.',
			'Um.',
			sentenceRanges(['One.'], ['Uno.']),
			[],
			false,
		);

		expect(ranges).toEqual([]);
	});
});
