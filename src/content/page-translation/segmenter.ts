import { generateIdentifier } from '@/shared/messaging';

import { discoverTextRuns, isContentText } from './dom-discovery';
import type { TextRun } from './dom-discovery';
import { buildSegmentInput, normalizeRun } from './segment-serializer';
import type { NormalizedRun, NormalizedTextToken, NormalizedToken } from './segment-serializer';

// Initial default pending per-model measurements (page-translation.md §5.2).
export const DEFAULT_MAX_SEGMENT_LENGTH = 2000;

export type SegmentInput = { format: 'text'; text: string } | { format: 'html'; html: string };

export type SegmentLinkAttributes = {
	href: string | null;
	target: string | null;
	rel: string | null;
};

export type SegmentInlineElementSnapshot = {
	element: Element;
	tagName: string;
	marker: string;
	linkAttributes: SegmentLinkAttributes | null;
};

export type SegmentTextRange = {
	node: Text;
	startOffset: number;
	endOffset: number;
	originalText: string;
};

export type TranslationSegmentSnapshot = {
	container: Element;
	textRanges: SegmentTextRange[];
	inlineElements: SegmentInlineElementSnapshot[];
};

export type TranslationSegment = {
	segmentId: string;
	rootContainer: Element;
	input: SegmentInput;
	lang: string | null;
	generation: number;
	snapshot: TranslationSegmentSnapshot;
};

export type SegmenterOptions = {
	maxSegmentLength?: number;
};

export type SegmentRootOptions = {
	signal?: AbortSignal;
};

export type Segmenter = {
	segmentRoot: (root: Element, options?: SegmentRootOptions) => TranslationSegment[];
};

type ChunkRange = { start: number; end: number };

export function createSegmenter(options: SegmenterOptions = {}): Segmenter {
	const maxSegmentLength = options.maxSegmentLength ?? DEFAULT_MAX_SEGMENT_LENGTH;

	function segmentRoot(
		root: Element,
		segmentOptions: SegmentRootOptions = {},
	): TranslationSegment[] {
		segmentOptions.signal?.throwIfAborted();

		const runs = discoverTextRuns(root, { signal: segmentOptions.signal });
		const segments: TranslationSegment[] = [];

		for (const run of runs) {
			if (run.conflicts.length > 0) {
				continue;
			}

			segments.push(...buildRunSegments(run, maxSegmentLength));
		}

		return segments;
	}

	return { segmentRoot };
}

function buildRunSegments(run: TextRun, maxSegmentLength: number): TranslationSegment[] {
	const normalized = normalizeRun(run);
	if (!isContentText(normalized.normalizedText)) {
		return [];
	}

	const segments: TranslationSegment[] = [];
	for (const chunk of splitIntoChunks(normalized, maxSegmentLength)) {
		const segment = buildSegment(run, normalized, chunk);
		if (segment) {
			segments.push(segment);
		}
	}

	return segments;
}

function collectSentenceBoundaries(text: string): number[] {
	const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
	const boundaries: number[] = [];

	for (const { index, segment } of segmenter.segment(text)) {
		const end = index + segment.length;
		if (end > 0 && end < text.length) {
			boundaries.push(end);
		}
	}

	return boundaries;
}

function isValidSplitPoint(normalized: NormalizedRun, offset: number): boolean {
	let depth = 0;
	let lastNorm = 0;

	for (const token of normalized.tokens) {
		if (token.kind === 'text') {
			if (offset <= lastNorm) {
				return depth === 0;
			}
			if (offset < token.normEnd) {
				return depth === 0;
			}
			lastNorm = token.normEnd;
		} else if (token.kind === 'inline-open') {
			if (offset <= lastNorm) {
				return depth === 0;
			}
			depth += 1;
		} else {
			if (offset <= lastNorm) {
				return depth - 1 === 0;
			}
			depth -= 1;
		}
	}

	return depth === 0;
}

function sliceTokens(normalized: NormalizedRun, start: number, end: number): NormalizedToken[] {
	const chunk: NormalizedToken[] = [];
	let lastNorm = 0;

	for (const token of normalized.tokens) {
		if (token.kind === 'text') {
			const overlapStart = Math.max(start, token.normStart);
			const overlapEnd = Math.min(end, token.normEnd);
			if (overlapStart < overlapEnd) {
				chunk.push(narrowTextToken(token, overlapStart, overlapEnd));
			}
			lastNorm = Math.max(lastNorm, token.normEnd);
		} else if (token.kind === 'inline-open') {
			if (lastNorm >= start && lastNorm < end) {
				chunk.push(token);
			}
		} else if (lastNorm > start && lastNorm <= end) {
			chunk.push(token);
		}
	}

	return chunk;
}

function narrowTextToken(
	token: NormalizedTextToken,
	start: number,
	end: number,
): NormalizedTextToken {
	const pieces: NormalizedTextToken['pieces'] = [];
	let norm = token.normStart;
	let sourceStart = -1;
	let sourceEnd = -1;

	for (const piece of token.pieces) {
		const pieceStart = norm;
		const pieceEnd = norm + piece.text.length;
		norm = pieceEnd;

		const overlapStart = Math.max(start, pieceStart);
		const overlapEnd = Math.min(end, pieceEnd);
		if (overlapStart >= overlapEnd) {
			continue;
		}

		const from = overlapStart - pieceStart;
		const to = overlapEnd - pieceStart;
		if (sourceStart < 0) {
			sourceStart = piece.sourceStart + from;
		}
		sourceEnd = piece.sourceStart + to;

		pieces.push({
			text: piece.text.slice(from, to),
			sourceStart: piece.sourceStart + from,
			sourceEnd: piece.sourceStart + to,
			trimmable: piece.trimmable,
		});
	}

	const text = pieces.map((piece) => piece.text).join('');

	return {
		kind: 'text',
		node: token.node,
		startOffset: sourceStart < 0 ? token.startOffset : sourceStart,
		endOffset: sourceEnd < 0 ? token.endOffset : sourceEnd,
		normStart: 0,
		normEnd: text.length,
		text,
		pieces,
	};
}

function measureChunk(normalized: NormalizedRun, start: number, end: number): number {
	return buildSegmentInput(sliceTokens(normalized, start, end)).payload.length;
}

function chunkHasContent(normalized: NormalizedRun, chunk: ChunkRange): boolean {
	return isContentText(normalized.normalizedText.slice(chunk.start, chunk.end));
}

function splitIntoChunks(normalized: NormalizedRun, maxSegmentLength: number): ChunkRange[] {
	const total = normalized.normalizedText.length;
	const validPoints = collectSentenceBoundaries(normalized.normalizedText).filter((point) =>
		isValidSplitPoint(normalized, point),
	);

	const chunks: ChunkRange[] = [];
	let chunkStart = 0;
	let acceptedEnd: number | null = null;

	for (const point of validPoints) {
		if (point <= chunkStart) {
			continue;
		}

		if (measureChunk(normalized, chunkStart, point) <= maxSegmentLength) {
			acceptedEnd = point;
			continue;
		}

		if (acceptedEnd !== null && acceptedEnd > chunkStart) {
			const chunk = { start: chunkStart, end: acceptedEnd };
			if (chunkHasContent(normalized, chunk)) {
				chunks.push(chunk);
			}
			chunkStart = acceptedEnd;
			acceptedEnd = null;

			if (measureChunk(normalized, chunkStart, point) <= maxSegmentLength) {
				acceptedEnd = point;
			}
		}
	}

	if (
		acceptedEnd !== null &&
		acceptedEnd > chunkStart &&
		measureChunk(normalized, chunkStart, total) > maxSegmentLength
	) {
		const chunk = { start: chunkStart, end: acceptedEnd };
		if (chunkHasContent(normalized, chunk)) {
			chunks.push(chunk);
		}
		chunkStart = acceptedEnd;
	}

	const tail = { start: chunkStart, end: total };
	if (chunkHasContent(normalized, tail)) {
		chunks.push(tail);
	}

	return chunks;
}

function captureLinkAttributes(element: Element): SegmentLinkAttributes {
	return {
		href: element.getAttribute('href'),
		target: element.getAttribute('target'),
		rel: element.getAttribute('rel'),
	};
}

function buildSegment(
	run: TextRun,
	normalized: NormalizedRun,
	chunk: ChunkRange,
): TranslationSegment | null {
	const chunkTokens = sliceTokens(normalized, chunk.start, chunk.end);
	const input = buildSegmentInput(chunkTokens);

	const textRanges = chunkTokens.flatMap((token) => {
		if (token.kind !== 'text' || token.text.length === 0) {
			return [];
		}

		return [
			{
				node: token.node,
				startOffset: token.startOffset,
				endOffset: token.endOffset,
				originalText: token.node.data.slice(token.startOffset, token.endOffset),
			},
		];
	});

	if (textRanges.length === 0 && input.inlineElements.length === 0) {
		return null;
	}

	const inlineElements = input.inlineElements.map((entry) => ({
		element: entry.element,
		tagName: entry.tagName,
		marker: entry.marker,
		linkAttributes: entry.tagName === 'a' ? captureLinkAttributes(entry.element) : null,
	}));

	return {
		segmentId: generateIdentifier(),
		rootContainer: run.container,
		input:
			input.format === 'text'
				? { format: 'text', text: input.payload }
				: { format: 'html', html: input.payload },
		lang: run.lang,
		generation: 0,
		snapshot: { container: run.container, textRanges, inlineElements },
	};
}
