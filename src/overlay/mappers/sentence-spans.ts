import { NO_SPAN_MAPPER } from '../mapping';
import { createUtf8OffsetMap, utf16RangeForByteRange } from '../utf8-range';
import type { SpanCandidate, SpanMapInput, SpanMapper } from '../mapping';
import type { Utf16Range } from '../utf8-range';
import type { OverlayMatch } from '../types';

const WHITESPACE_PATTERN = /\s/u;

// The pinned Bergamot bindings expose per-sentence ranges and nothing finer, so a term that
// only partly fills a sentence has no safe replacement range (bergamot.md §16, dictionaries.md §8).
export const SENTENCE_SPANS_MAPPER: SpanMapper = Object.freeze({
	id: 'sentence-spans',
	canApplyPost: true,
	canMapPartial: false,
	map: mapSentenceSpans,
});

export const SPAN_MAPPERS: readonly SpanMapper[] = Object.freeze([
	SENTENCE_SPANS_MAPPER,
	NO_SPAN_MAPPER,
]);

export function selectSpanMapper(id: SpanMapper['id']): SpanMapper {
	return SPAN_MAPPERS.find((mapper) => mapper.id === id) ?? NO_SPAN_MAPPER;
}

type SentenceSpan = {
	readonly source: Utf16Range;
	readonly target: Utf16Range;
};

function mapSentenceSpans(input: SpanMapInput): SpanCandidate[] {
	// The engine ranges address the marker serialization, so a splice driven by them could drop
	// a reference marker and make the renderer reject the whole segment.
	if (input.format !== 'text') {
		return input.matches.map((match) => ({ match, status: 'invalid', target: null }));
	}

	const spans = readSentenceSpans(input);

	return input.matches.map((match) => locateMatch(input, spans, match));
}

// A range list is only usable when it stays inside both texts and keeps the order the engine
// reported: sentence i precedes sentence i+1 without overlapping it.
function readSentenceSpans(input: SpanMapInput): readonly SentenceSpan[] {
	const sourceMap = createUtf8OffsetMap(input.sourceText);
	const targetMap = createUtf8OffsetMap(input.translatedText);
	const spans: SentenceSpan[] = [];
	let previousSourceEnd = 0;
	let previousTargetEnd = 0;

	for (const sentence of input.sentences) {
		const source = utf16RangeForByteRange(sourceMap, sentence.source.begin, sentence.source.end);
		const target = utf16RangeForByteRange(targetMap, sentence.target.begin, sentence.target.end);

		if (!isUsableRange(source, previousSourceEnd, input.sourceText)) {
			return [];
		}

		if (!isUsableRange(target, previousTargetEnd, input.translatedText)) {
			return [];
		}

		spans.push({ source, target });
		previousSourceEnd = source.end;
		previousTargetEnd = target.end;
	}

	return spans;
}

function isUsableRange(
	range: Utf16Range | null,
	previousEnd: number,
	text: string,
): range is Utf16Range {
	if (range === null || !Number.isInteger(range.start) || !Number.isInteger(range.end)) {
		return false;
	}

	if (range.start < previousEnd || range.end < range.start || range.end > text.length) {
		return false;
	}

	return !splitsSurrogatePair(text, range.start) && !splitsSurrogatePair(text, range.end);
}

function splitsSurrogatePair(text: string, index: number): boolean {
	if (index <= 0 || index >= text.length) {
		return false;
	}

	const before = text.charCodeAt(index - 1);
	const after = text.charCodeAt(index);

	return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function locateMatch(
	input: SpanMapInput,
	spans: readonly SentenceSpan[],
	match: OverlayMatch,
): SpanCandidate {
	if (match.coversWholeSegment) {
		return {
			match,
			status: 'exact',
			target: trimRange(input.translatedText, { start: 0, end: input.translatedText.length }),
		};
	}

	const covering = spans.filter(
		(span) =>
			match.start >= span.source.start &&
			match.end <= span.source.end &&
			isBlank(input.sourceText.slice(span.source.start, match.start)) &&
			isBlank(input.sourceText.slice(match.end, span.source.end)),
	);

	if (covering.length > 1) {
		return { match, status: 'ambiguous', target: null };
	}

	const single = covering[0];

	// The spacing around a sentence is the page layout, not the rule, so the replacement keeps it.
	if (single !== undefined) {
		return { match, status: 'exact', target: trimRange(input.translatedText, single.target) };
	}

	const touched = spans.some(
		(span) => match.start < span.source.end && match.end > span.source.start,
	);

	return { match, status: touched ? 'partial' : 'invalid', target: null };
}

function trimRange(text: string, range: Utf16Range): Utf16Range {
	let start = range.start;
	let end = range.end;

	while (start < end && WHITESPACE_PATTERN.test(text[start] ?? '')) {
		start += 1;
	}

	while (end > start && WHITESPACE_PATTERN.test(text[end - 1] ?? '')) {
		end -= 1;
	}

	return { start, end };
}

function isBlank(value: string): boolean {
	return value.trim().length === 0;
}
