export type SelectorStrategy = 'id' | 'attribute' | 'anchored-path' | 'positional-path' | 'similar';

export type SelectorCandidate = {
	selector: string;
	strategy: SelectorStrategy;
	matches: number;
};

// Attributes a site uses to identify a region for its own code. They survive
// styling and layout changes far better than a positional path.
const IDENTITY_ATTRIBUTES = [
	'data-testid',
	'data-test',
	'data-component',
	'data-widget',
	'aria-label',
];

const SEMANTIC_ROLES = ['navigation', 'banner', 'complementary', 'contentinfo', 'main', 'search'];

const MAX_PATH_DEPTH = 6;

// Ids produced by frameworks are usually long hexadecimal or numeric strings,
// start with a digit, or carry a React useId marker, and change between
// renders, so they are not stable anchors.
const GENERATED_ID_PATTERN = /^(?:\d|[0-9a-f]{8,}$|.*[-_]\d{3,}$)|[:_]r[0-9a-z]+:|:R[0-9a-z]+:/i;

export function escapeCssIdentifier(value: string): string {
	if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
		return CSS.escape(value);
	}

	return value.replace(/[^a-zA-Z0-9_-]/g, (character) => `\\${character}`);
}

function escapeCssString(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function countMatches(document: Document, selector: string): number {
	try {
		return document.querySelectorAll(selector).length;
	} catch {
		return 0;
	}
}

function isStableId(id: string, document: Document): boolean {
	return (
		id.length > 0 &&
		!GENERATED_ID_PATTERN.test(id) &&
		countMatches(document, `#${escapeCssIdentifier(id)}`) === 1
	);
}

function hasSiblingsOfType(element: Element): boolean {
	const parent = element.parentElement;

	if (!parent) {
		return false;
	}

	return parent.children.length > 1;
}

function nthOfType(element: Element): string {
	const tag = escapeCssIdentifier(element.localName);
	const parent = element.parentElement;

	if (!parent || !hasSiblingsOfType(element)) {
		return tag;
	}

	let index = 1;

	for (const sibling of parent.children) {
		if (sibling === element) {
			break;
		}

		if (sibling.localName === element.localName) {
			index += 1;
		}
	}

	return `${tag}:nth-of-type(${index})`;
}

function attributeSelector(element: Element): string | null {
	for (const name of IDENTITY_ATTRIBUTES) {
		const value = element.getAttribute(name);

		if (value !== null && value.trim().length > 0) {
			return `${escapeCssIdentifier(element.localName)}[${name}="${escapeCssString(value)}"]`;
		}
	}

	const role = element.getAttribute('role');

	if (role !== null && SEMANTIC_ROLES.includes(role)) {
		return `${escapeCssIdentifier(element.localName)}[role="${escapeCssString(role)}"]`;
	}

	return null;
}

function anchoredPath(element: Element, document: Document): string | null {
	const segments: string[] = [];

	for (let current: Element | null = element; current; current = current.parentElement) {
		if (current === document.body || current === document.documentElement) {
			break;
		}

		const id = current.getAttribute('id');

		if (id !== null && isStableId(id, document)) {
			segments.unshift(`#${escapeCssIdentifier(id)}`);

			return segments.join(' > ');
		}

		segments.unshift(nthOfType(current));

		if (segments.length >= MAX_PATH_DEPTH) {
			return null;
		}
	}

	return null;
}

function positionalPath(element: Element, document: Document): string | null {
	const segments: string[] = [];

	for (let current: Element | null = element; current; current = current.parentElement) {
		if (current === document.documentElement) {
			break;
		}

		if (current === document.body) {
			segments.unshift('body');

			return segments.join(' > ');
		}

		segments.unshift(nthOfType(current));
	}

	return null;
}

function toCandidate(document: Document, selector: string, strategy: SelectorStrategy) {
	return { selector, strategy, matches: countMatches(document, selector) };
}

// Candidates run from the most stable anchor to the most positional one. The
// caller picks the first candidate that identifies exactly the picked element.
export function generateSelectorCandidates(element: Element): SelectorCandidate[] {
	const document = element.ownerDocument;
	const candidates: SelectorCandidate[] = [];
	const id = element.getAttribute('id');

	if (id !== null && isStableId(id, document)) {
		candidates.push(toCandidate(document, `#${escapeCssIdentifier(id)}`, 'id'));
	}

	const attribute = attributeSelector(element);

	if (attribute !== null) {
		candidates.push(toCandidate(document, attribute, 'attribute'));
	}

	const anchored = anchoredPath(element, document);

	if (anchored !== null) {
		candidates.push(toCandidate(document, anchored, 'anchored-path'));
	}

	const positional = positionalPath(element, document);

	if (positional !== null) {
		candidates.push(toCandidate(document, positional, 'positional-path'));
	}

	return candidates;
}

export function generateSelector(element: Element): SelectorCandidate | null {
	const candidates = generateSelectorCandidates(element);

	return candidates.find((candidate) => candidate.matches === 1) ?? candidates.at(-1) ?? null;
}

// Selectors that cover the picked element together with its look-alikes: the
// positional tail is dropped so every sibling produced by the same template
// matches, as long as the picked element itself stays covered.
export function generateSimilarSelectors(element: Element): SelectorCandidate[] {
	const document = element.ownerDocument;
	const candidates: SelectorCandidate[] = [];
	const attribute = attributeSelector(element);

	if (attribute !== null) {
		const candidate = toCandidate(document, attribute, 'similar');

		if (candidate.matches > 1) {
			candidates.push(candidate);
		}
	}

	const parent = element.parentElement;
	const parentSelector =
		parent === null
			? null
			: (generateSelectorCandidates(parent).find(
					(candidate) => candidate.strategy !== 'positional-path' && candidate.matches === 1,
				)?.selector ?? null);
	const tag = escapeCssIdentifier(element.localName);
	const similarSelector = parentSelector === null ? `${tag}` : `${parentSelector} > ${tag}`;

	if (similarSelector !== `${tag}` || parent === null) {
		const candidate = toCandidate(document, similarSelector, 'similar');

		if (candidate.matches > 1 && element.matches(similarSelector)) {
			candidates.push(candidate);
		}
	}

	return candidates;
}
