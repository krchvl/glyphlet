import { generateIdentifier } from '@/shared/messaging';

import { isMeaningfulText } from './dom-discovery';
import { REFERENCE_MARKER_ATTRIBUTE } from './element-policy';
import { escapeHtml } from './segment-serializer';
import type {
	InlineAncestorSnapshot,
	SegmentInlineElementSnapshot,
	SegmentTextRange,
	TranslationSegment,
} from './segmenter';

type TokenChild =
	| { readonly kind: 'range'; readonly range: SegmentTextRange }
	| { readonly kind: 'element'; readonly entry: SegmentInlineElementSnapshot };

function compareDocumentNodes(a: Node, b: Node): number {
	if (a === b) {
		return 0;
	}

	const position = a.compareDocumentPosition(b);

	if ((position & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
		return -1;
	}

	if ((position & Node.DOCUMENT_POSITION_PRECEDING) !== 0) {
		return 1;
	}

	return Number.NaN;
}

function trimChain(
	chain: readonly InlineAncestorSnapshot[],
	restricted: Element,
): readonly InlineAncestorSnapshot[] | null {
	const index = chain.findIndex((entry) => entry.element === restricted);

	// Chains are ordered innermost first, so the entries before `restricted` are
	// the ancestors between the recorded element and `restricted`, which becomes
	// the container of the fallback segment. The entries from `restricted` up
	// stand above that container and must not be validated against it.
	if (index >= 0) {
		return chain.slice(0, index);
	}

	return chain.length === 0 ? [] : null;
}

function trimRange(range: SegmentTextRange, restricted: Element): SegmentTextRange | null {
	if (range.parent === restricted) {
		return { ...range, ancestorChain: [] };
	}

	const chain = trimChain(range.ancestorChain, restricted);

	return chain === null ? null : { ...range, ancestorChain: chain };
}

function captureLinkAttributes(element: Element) {
	return element.localName === 'a'
		? {
				href: element.getAttribute('href'),
				target: element.getAttribute('target'),
				rel: element.getAttribute('rel'),
			}
		: null;
}

/**
 * Re-segments a structured segment rejected for unstable engine markers into
 * fallback segments: every top-level inline element becomes its own segment
 * (keeping the element in place so links and emphasis survive) and every group
 * of adjacent container text nodes becomes a plain-text segment. Every
 * meaningful source range must be covered exactly once, otherwise the fallback
 * is aborted and the original segment keeps its failed outcome.
 */
export function buildFallbackSegments(segment: TranslationSegment): TranslationSegment[] {
	const { container, textRanges, inlineElements } = segment.snapshot;
	const topLevelEntries = inlineElements.filter((entry) => entry.ancestorChain.length === 0);

	if (topLevelEntries.length === 0) {
		return [];
	}

	const tokenChildren: TokenChild[] = [
		...textRanges
			.filter((range) => range.parent === container)
			.map((range): TokenChild => ({ kind: 'range', range })),
		...topLevelEntries.map((entry): TokenChild => ({ kind: 'element', entry })),
	];

	tokenChildren.sort((a, b) => {
		const nodeA = a.kind === 'range' ? a.range.node : a.entry.element;
		const nodeB = b.kind === 'range' ? b.range.node : b.entry.element;

		return compareDocumentNodes(nodeA, nodeB);
	});

	for (let index = 1; index < tokenChildren.length; index += 1) {
		const previous = tokenChildren[index - 1];
		const current = tokenChildren[index];

		if (!previous || !current) {
			continue;
		}

		const previousNode = previous.kind === 'range' ? previous.range.node : previous.entry.element;
		const currentNode = current.kind === 'range' ? current.range.node : current.entry.element;

		if (Number.isNaN(compareDocumentNodes(previousNode, currentNode))) {
			return [];
		}
	}

	const covered = new Set<SegmentTextRange>();
	const children: TranslationSegment[] = [];

	const cover = (ranges: readonly SegmentTextRange[]): boolean => {
		for (const range of ranges) {
			if (covered.has(range)) {
				return false;
			}
		}

		for (const range of ranges) {
			covered.add(range);
		}

		return true;
	};

	const makeSegment = (
		segmentContainer: Element,
		input: TranslationSegment['input'],
		segmentRanges: readonly SegmentTextRange[],
		segmentElements: readonly SegmentInlineElementSnapshot[],
	): TranslationSegment => ({
		segmentId: generateIdentifier(),
		rootContainer: segment.rootContainer,
		input,
		lang: segment.lang,
		generation: 0,
		fallback: true,
		snapshot: {
			container: segmentContainer,
			containerLinkAttributes:
				segmentContainer === container
					? segment.snapshot.containerLinkAttributes
					: captureLinkAttributes(segmentContainer),
			textRanges: segmentRanges,
			inlineElements: segmentElements,
		},
	});

	const pushTextGroup = (
		targetContainer: Element,
		ranges: readonly Pick<SegmentTextRange, 'originalText'>[],
		originals: readonly SegmentTextRange[],
	): boolean => {
		const text = ranges.map((range) => range.originalText).join('');

		if (!isMeaningfulText(text)) {
			return true;
		}

		if (!cover(originals)) {
			return false;
		}

		children.push(makeSegment(targetContainer, { format: 'text', text }, originals, []));

		return true;
	};

	const pushMarkerChild = (entry: SegmentInlineElementSnapshot): boolean => {
		const restricted = entry.element;
		const pairs: Array<{ original: SegmentTextRange; trimmed: SegmentTextRange }> = [];

		for (const range of textRanges) {
			if (!restricted.contains(range.node)) {
				continue;
			}

			const trimmed = trimRange(range, restricted);

			if (trimmed === null) {
				return false;
			}

			pairs.push({ original: range, trimmed });
		}

		const nestedEntries: SegmentInlineElementSnapshot[] = [];

		for (const candidate of inlineElements) {
			if (candidate === entry || !restricted.contains(candidate.element)) {
				continue;
			}

			const chain = trimChain(candidate.ancestorChain, restricted);

			if (chain === null) {
				return false;
			}

			nestedEntries.push({ ...candidate, ancestorChain: chain });
		}

		if (nestedEntries.length === 0) {
			let group: Array<{ original: SegmentTextRange; trimmed: SegmentTextRange }> = [];

			const flushGroup = (): boolean => {
				if (group.length === 0) {
					return true;
				}

				const originals = group.map((pair) => pair.original);
				const trimmed = group.map((pair) => pair.trimmed);
				group = [];

				return pushTextGroup(restricted, trimmed, originals);
			};

			for (const pair of pairs) {
				const previous = group[group.length - 1];

				if (previous && previous.trimmed.node.nextSibling !== pair.trimmed.node) {
					if (!flushGroup()) {
						return false;
					}
				}

				group.push(pair);
			}

			return flushGroup();
		}

		const rangesByNode = new Map<Text, SegmentTextRange>(
			textRanges.map((range) => [range.node, range]),
		);
		const entriesByElement = new Map(
			nestedEntries.map((candidate) => [candidate.element, candidate] as const),
		);
		const parts: string[] = [];

		const walk = (parent: Node): void => {
			for (const child of parent.childNodes) {
				if (child.nodeType === Node.TEXT_NODE) {
					const range = rangesByNode.get(child as Text);

					if (range) {
						parts.push(escapeHtml(range.originalText));
					}

					continue;
				}

				if (child.nodeType !== Node.ELEMENT_NODE) {
					continue;
				}

				const candidate = entriesByElement.get(child as Element);

				if (candidate) {
					parts.push(`<${candidate.tagName} ${REFERENCE_MARKER_ATTRIBUTE}="${candidate.marker}">`);
					walk(child);
					parts.push(`</${candidate.tagName}>`);
				}
			}
		};

		walk(restricted);
		const html = parts.join('');

		if (!isMeaningfulText(html.replaceAll(/<[^>]*>/g, ''))) {
			return true;
		}

		if (!cover(pairs.map((pair) => pair.original))) {
			return false;
		}

		children.push(
			makeSegment(
				restricted,
				{ format: 'html', html },
				pairs.map((pair) => pair.trimmed),
				nestedEntries,
			),
		);

		return true;
	};

	let textGroup: SegmentTextRange[] = [];

	const flushTextGroup = (): boolean => {
		if (textGroup.length === 0) {
			return true;
		}

		const group = textGroup;
		textGroup = [];

		return pushTextGroup(container, group, group);
	};

	for (const child of tokenChildren) {
		if (child.kind === 'range') {
			const previous = textGroup[textGroup.length - 1];

			if (previous && previous.node.nextSibling !== child.range.node) {
				if (!flushTextGroup()) {
					return [];
				}
			}

			textGroup.push(child.range);
			continue;
		}

		if (!flushTextGroup()) {
			return [];
		}

		if (!pushMarkerChild(child.entry)) {
			return [];
		}
	}

	if (!flushTextGroup()) {
		return [];
	}

	if (children.length === 0) {
		return [];
	}

	for (const range of textRanges) {
		if (isMeaningfulText(range.originalText) && !covered.has(range)) {
			return [];
		}
	}

	return children;
}
