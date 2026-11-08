import { generateIdentifier } from '@/shared/messaging';

import { discoverTextRuns, isMeaningfulText } from './dom-discovery';
import type { TextRun } from './dom-discovery';
import { buildSegmentInput, normalizeRun } from './segment-serializer';
import type { NormalizedRun, NormalizedTextToken, NormalizedToken } from './segment-serializer';

// Initial default pending per-model measurements (page-translation.md §5.2).
export const DEFAULT_MAX_SEGMENT_LENGTH = 2000;

export type SegmentInput =
	| { readonly format: 'text'; readonly text: string }
	| { readonly format: 'html'; readonly html: string };

export type SegmentLinkAttributes = {
	readonly href: string | null;
	readonly target: string | null;
	readonly rel: string | null;
};

export type InlineAncestorSnapshot = {
	readonly element: Element;
	readonly marker: string;
};

export type SegmentInlineElementSnapshot = {
	readonly element: Element;
	readonly tagName: string;
	readonly marker: string;
	readonly linkAttributes: SegmentLinkAttributes | null;
	readonly ancestorChain: readonly InlineAncestorSnapshot[];
};

export type SegmentTextRange = {
	readonly node: Text;
	readonly parent: Element;
	readonly ancestorChain: readonly InlineAncestorSnapshot[];
	readonly startOffset: number;
	readonly endOffset: number;
	readonly originalText: string;
	readonly nodeText: string;
};

export type TranslationSegmentSnapshot = {
	readonly container: Element;
	readonly containerLinkAttributes: SegmentLinkAttributes | null;
	readonly textRanges: readonly SegmentTextRange[];
	readonly inlineElements: readonly SegmentInlineElementSnapshot[];
};

export type TranslationSegment = {
	readonly segmentId: string;
	readonly rootContainer: Element;
	readonly input: SegmentInput;
	readonly lang: string | null;
	readonly generation: number;
	readonly snapshot: TranslationSegmentSnapshot;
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
	if (!isMeaningfulText(normalized.normalizedText)) {
		return [];
	}

	const segments: TranslationSegment[] = [];
	for (const chunk of splitIntoChunks(normalized, maxSegmentLength, run.lang)) {
		const segment = buildSegment(run, normalized, chunk);
		if (segment) {
			segments.push(segment);
		}
	}

	return segments;
}

function collectSentenceBoundaries(text: string, locale: string | null): number[] {
	const segmenter = createSentenceSegmenter(locale);
	const boundaries: number[] = [];

	for (const { index, segment } of segmenter.segment(text)) {
		const end = index + segment.length;
		if (end > 0 && end < text.length) {
			boundaries.push(end);
		}
	}

	return boundaries;
}

function createSentenceSegmenter(locale: string | null): Intl.Segmenter {
	if (!locale) {
		return new Intl.Segmenter(undefined, { granularity: 'sentence' });
	}

	try {
		return new Intl.Segmenter(locale, { granularity: 'sentence' });
	} catch {
		// The lang attribute is page-controlled and can be a structurally invalid
		// tag; the runtime default locale is the only safe fallback.
		return new Intl.Segmenter(undefined, { granularity: 'sentence' });
	}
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

		// Piece source ranges may be longer than their normalized text (a CRLF
		// break normalizes to one "\n"), so source positions scale proportionally.
		const pieceSourceLength = piece.sourceEnd - piece.sourceStart;
		const sliceSourceStart =
			piece.sourceStart + Math.round((from / piece.text.length) * pieceSourceLength);
		const sliceSourceEnd =
			piece.sourceStart + Math.round((to / piece.text.length) * pieceSourceLength);

		if (sourceStart < 0) {
			sourceStart = sliceSourceStart;
		}
		sourceEnd = sliceSourceEnd;

		pieces.push({
			text: piece.text.slice(from, to),
			sourceStart: sliceSourceStart,
			sourceEnd: sliceSourceEnd,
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
	return isMeaningfulText(normalized.normalizedText.slice(chunk.start, chunk.end));
}

function pushChunk(
	chunks: ChunkRange[],
	normalized: NormalizedRun,
	start: number,
	end: number,
): void {
	if (end <= start) {
		return;
	}

	const chunk: ChunkRange = { start, end };
	if (chunkHasContent(normalized, chunk)) {
		chunks.push(chunk);
	}
}

function splitIntoChunks(
	normalized: NormalizedRun,
	maxSegmentLength: number,
	locale: string | null,
): ChunkRange[] {
	const total = normalized.normalizedText.length;
	const validPoints = collectSentenceBoundaries(normalized.normalizedText, locale).filter((point) =>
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
			pushChunk(chunks, normalized, chunkStart, acceptedEnd);
			chunkStart = acceptedEnd;
			acceptedEnd = null;

			if (measureChunk(normalized, chunkStart, point) <= maxSegmentLength) {
				acceptedEnd = point;
				continue;
			}
		}

		// The point is the first valid boundary after chunkStart, so the region
		// [chunkStart..point] is a single sentence that alone exceeds the limit:
		// it is isolated as an oversized chunk and splitting continues after it.
		pushChunk(chunks, normalized, chunkStart, point);
		chunkStart = point;
		acceptedEnd = null;
	}

	if (
		acceptedEnd !== null &&
		acceptedEnd > chunkStart &&
		measureChunk(normalized, chunkStart, total) > maxSegmentLength
	) {
		pushChunk(chunks, normalized, chunkStart, acceptedEnd);
		chunkStart = acceptedEnd;
	}

	pushChunk(chunks, normalized, chunkStart, total);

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

	const textRanges: SegmentTextRange[] = [];
	const inlineElements: SegmentInlineElementSnapshot[] = [];

	// The open-element stack mirrors the serialized token stream, so the captured
	// ancestor chains are exactly the nesting the translation payload carries.
	const openAncestors: InlineAncestorSnapshot[] = [];
	const markerByElement = new Map(
		input.inlineElements.map((entry) => [entry.element, entry.marker] as const),
	);

	for (const token of chunkTokens) {
		if (token.kind === 'inline-open') {
			const marker = markerByElement.get(token.element);
			if (marker === undefined) {
				throw new Error('Serialized inline element is missing its reference marker.');
			}

			inlineElements.push({
				element: token.element,
				tagName: token.element.localName,
				marker,
				linkAttributes:
					token.element.localName === 'a' ? captureLinkAttributes(token.element) : null,
				ancestorChain: [...openAncestors].reverse(),
			});
			openAncestors.push({ element: token.element, marker });
		} else if (token.kind === 'inline-close') {
			openAncestors.pop();
		} else if (token.text.length > 0) {
			const parent = openAncestors[openAncestors.length - 1]?.element ?? run.container;

			textRanges.push({
				node: token.node,
				parent,
				ancestorChain: [...openAncestors.slice(0, -1)].reverse(),
				startOffset: token.startOffset,
				endOffset: token.endOffset,
				originalText: token.node.data.slice(token.startOffset, token.endOffset),
				nodeText: token.node.data,
			});
		}
	}

	if (textRanges.length === 0 && inlineElements.length === 0) {
		return null;
	}

	return {
		segmentId: generateIdentifier(),
		rootContainer: run.container,
		input:
			input.format === 'text'
				? { format: 'text', text: input.payload }
				: { format: 'html', html: input.payload },
		lang: run.lang,
		generation: 0,
		snapshot: {
			container: run.container,
			containerLinkAttributes:
				run.container.localName === 'a' ? captureLinkAttributes(run.container) : null,
			textRanges,
			inlineElements,
		},
	};
}
