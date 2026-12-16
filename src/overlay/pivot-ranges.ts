import { createUtf8OffsetMap, utf16RangeForByteRange } from './utf8-range';
import type { EngineSentenceRange } from './mapping';
import type { Utf16Range } from './utf8-range';

type ComposedRange = {
	readonly source: Utf16Range;
	readonly target: Utf16Range;
};

export function composePivotSentenceRanges(
	sourceText: string,
	intermediateText: string,
	targetText: string,
	firstLeg: readonly EngineSentenceRange[],
	secondLeg: readonly EngineSentenceRange[],
	legOverlayApplied: boolean,
): EngineSentenceRange[] {
	if (legOverlayApplied) {
		return [];
	}

	const firstSpans = readSpans(sourceText, intermediateText, firstLeg);
	const secondSpans = readSpans(intermediateText, targetText, secondLeg);

	if (firstSpans.length === 0 || secondSpans.length === 0) {
		return [];
	}

	const composed: ComposedRange[] = [];
	let previousSourceEnd = 0;
	let previousTargetEnd = 0;

	for (const first of firstSpans) {
		const matches = secondSpans.filter(
			(second) =>
				second.source.start === first.target.start && second.source.end === first.target.end,
		);

		if (matches.length !== 1) {
			continue;
		}

		const second = matches[0]!;
		if (
			first.source.start < previousSourceEnd ||
			second.target.start < previousTargetEnd ||
			first.source.end > sourceText.length ||
			second.target.end > targetText.length
		) {
			return [];
		}

		composed.push({ source: first.source, target: second.target });
		previousSourceEnd = first.source.end;
		previousTargetEnd = second.target.end;
	}

	if (composed.length === 0) {
		return [];
	}

	return composed.map((range) => ({
		source: byteRange(sourceText, range.source),
		target: byteRange(targetText, range.target),
	}));
}

function readSpans(
	sourceText: string,
	targetText: string,
	sentences: readonly EngineSentenceRange[],
): ComposedRange[] {
	const sourceMap = createUtf8OffsetMap(sourceText);
	const targetMap = createUtf8OffsetMap(targetText);
	const spans: ComposedRange[] = [];
	let previousSourceEnd = 0;
	let previousTargetEnd = 0;

	for (const sentence of sentences) {
		const source = utf16RangeForByteRange(sourceMap, sentence.source.begin, sentence.source.end);
		const target = utf16RangeForByteRange(targetMap, sentence.target.begin, sentence.target.end);

		if (
			source === null ||
			target === null ||
			source.start < previousSourceEnd ||
			target.start < previousTargetEnd ||
			source.end > sourceText.length ||
			target.end > targetText.length
		) {
			return [];
		}

		spans.push({ source, target });
		previousSourceEnd = source.end;
		previousTargetEnd = target.end;
	}

	return spans;
}

function byteRange(text: string, range: Utf16Range): { begin: number; end: number } {
	const encoder = new TextEncoder();
	return {
		begin: encoder.encode(text.slice(0, range.start)).length,
		end: encoder.encode(text.slice(0, range.end)).length,
	};
}
