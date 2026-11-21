import { isMeaningfulText } from '../dom-discovery';
import { INLINE_ALLOWLIST, REFERENCE_MARKER_ATTRIBUTE } from '../element-policy';
import type { TranslationSegment } from '../segmenter';

export type StructuredValidationResult =
	| { readonly valid: true }
	| { readonly valid: false; readonly detail: string; readonly unstableMarkers?: boolean };

export function validateSanitizedFragment(
	fragment: DocumentFragment,
	segment: TranslationSegment,
): StructuredValidationResult {
	if (!isMeaningfulText(fragment.textContent ?? '')) {
		return { valid: false, detail: 'Sanitized output has no translatable text.' };
	}

	const registry = new Map(
		segment.snapshot.inlineElements.map((entry) => [entry.marker, entry] as const),
	);
	const collected = collectFragmentNodes(fragment);

	if (collected === null) {
		return { valid: false, detail: 'Sanitized output nesting exceeds the supported depth.' };
	}

	const elements: Element[] = [];

	for (const node of collected) {
		if (node.nodeType === Node.ELEMENT_NODE) {
			elements.push(node as Element);
		} else if (node.nodeType !== Node.TEXT_NODE) {
			return { valid: false, detail: 'Sanitized output contains a non-text node.' };
		}
	}

	const elementsByMarker = new Map<string, Element>();

	for (const element of elements) {
		if (!INLINE_ALLOWLIST.has(element.localName)) {
			return {
				valid: false,
				detail: `Element <${element.localName}> is outside the inline allowlist.`,
			};
		}

		const attributes = [...element.attributes];
		const markerAttribute = attributes.find((attr) => attr.name === REFERENCE_MARKER_ATTRIBUTE);

		if (attributes.length !== 1 || !markerAttribute) {
			return {
				valid: false,
				detail: `Element <${element.localName}> must carry exactly one reference marker.`,
			};
		}

		const entry = registry.get(markerAttribute.value);

		if (!entry) {
			return {
				valid: false,
				detail: `Reference marker ${markerAttribute.value} does not belong to the segment.`,
			};
		}

		if (elementsByMarker.has(markerAttribute.value)) {
			return {
				valid: false,
				unstableMarkers: true,
				detail: `Reference marker ${markerAttribute.value} occurs more than once.`,
			};
		}

		// The pinned engine can drop a marker's text entirely while moving it
		// outside the element during realignment; applying that would silently
		// erase the link or emphasis content. Fail the segment closed instead.
		// Markers whose source held no meaningful text (preserved whitespace
		// spans) are legitimately empty: the builder keeps their content.
		if (entry.hasText && !isMeaningfulText(element.textContent ?? '')) {
			return {
				valid: false,
				unstableMarkers: true,
				detail: `Reference marker ${markerAttribute.value} has no text content.`,
			};
		}

		if (element.localName !== entry.tagName) {
			return {
				valid: false,
				detail: `Reference marker ${markerAttribute.value} changed the source tag name.`,
			};
		}

		elementsByMarker.set(markerAttribute.value, element);
	}

	for (const [marker, entry] of registry) {
		const element = elementsByMarker.get(marker);

		if (!element) {
			return { valid: false, detail: `Reference marker ${marker} is missing from the output.` };
		}

		const parentNode = element.parentNode;
		const parentMarker =
			parentNode && parentNode.nodeType === Node.ELEMENT_NODE
				? ((parentNode as Element).getAttribute(REFERENCE_MARKER_ATTRIBUTE) ?? null)
				: null;
		const expectedMarker = entry.ancestorChain[0]?.marker ?? null;

		if (parentMarker !== expectedMarker) {
			return {
				valid: false,
				detail: `Reference marker ${marker} is nested under an incompatible ancestor.`,
			};
		}
	}

	return { valid: true };
}

// The sanitized output is engine-controlled markup: a nesting depth beyond
// MAX_STRUCTURED_DEPTH is rejected instead of trusting the JS stack limit.
export const MAX_STRUCTURED_DEPTH = 64;

export function collectFragmentNodes(fragment: DocumentFragment): Node[] | null {
	const nodes: Node[] = [];
	const stack: Array<{ parent: Node; depth: number }> = [{ parent: fragment, depth: 0 }];

	while (stack.length > 0) {
		const entry = stack.pop();

		if (!entry) {
			break;
		}

		const children = [...entry.parent.childNodes];

		// Pushed in reverse so popping yields depth-first document order.
		for (let index = children.length - 1; index >= 0; index -= 1) {
			const child = children[index]!;

			nodes.push(child);

			if (child.nodeType === Node.ELEMENT_NODE) {
				const depth = entry.depth + 1;

				if (depth > MAX_STRUCTURED_DEPTH) {
					return null;
				}

				stack.push({ parent: child, depth });
			}
		}
	}

	return nodes;
}
