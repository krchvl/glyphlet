import { isOwnedUiElement } from '@/content/owned-ui';

export const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

export const REFERENCE_MARKER_ATTRIBUTE = 'data-glyphlet-ref';

export const IGNORE_ATTRIBUTE = 'data-glyphlet-ignore';

export const HIDDEN_ATTRIBUTE = 'hidden';

export const INERT_ATTRIBUTE = 'inert';

export const CONTENTEDITABLE_ATTRIBUTE = 'contenteditable';

export const ARIA_HIDDEN_ATTRIBUTE = 'aria-hidden';

export const LANG_ATTRIBUTE = 'lang';

export const INLINE_ALLOWLIST: ReadonlySet<string> = new Set([
	'a',
	'abbr',
	'b',
	'cite',
	'del',
	'em',
	'i',
	'ins',
	'mark',
	'q',
	'small',
	'span',
	'strong',
	'sub',
	'sup',
	'time',
	'u',
]);

export const EXCLUDED_ELEMENTS: ReadonlySet<string> = new Set([
	'applet',
	'audio',
	'canvas',
	'code',
	'datalist',
	'embed',
	'frame',
	'frameset',
	'hr',
	'iframe',
	'img',
	'input',
	'kbd',
	'math',
	'noscript',
	'object',
	'option',
	'picture',
	'pre',
	'samp',
	'script',
	'select',
	'source',
	'style',
	'svg',
	'template',
	'textarea',
	'track',
	'video',
]);

// Metadata elements carry information in attributes and render nothing, so they
// must neither join the token stream nor break the sentence they sit in. The
// exclusion set is a run boundary, which would cut paragraph text apart at
// every annotation.
export const TRANSPARENT_ELEMENTS: ReadonlySet<string> = new Set(['base', 'link', 'meta']);

export const BLOCK_ELEMENTS: ReadonlySet<string> = new Set([
	'address',
	'article',
	'aside',
	'blockquote',
	'caption',
	'dd',
	'details',
	'div',
	'dl',
	'dt',
	'fieldset',
	'figcaption',
	'figure',
	'footer',
	'form',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'header',
	'legend',
	'li',
	'main',
	'menu',
	'nav',
	'ol',
	'p',
	'section',
	'summary',
	'table',
	'tbody',
	'td',
	'tfoot',
	'th',
	'thead',
	'tr',
	'ul',
]);

export const BLOCK_LEVEL_DISPLAYS: ReadonlySet<string> = new Set([
	'block',
	'flex',
	'flow-root',
	'grid',
	'list-item',
	'table',
	'table-caption',
	'table-cell',
	'table-footer-group',
	'table-header-group',
	'table-row',
	'table-row-group',
]);

export type WhitespaceMode = 'collapse' | 'collapse-keep-newlines' | 'preserve';

// User-defined per-site exclusions. The policy answers for one document and is
// asked about every element the traversal would otherwise translate.
export type UserExclusionPolicy = {
	isExcluded: (element: Element) => boolean;
	// Called before each traversal so a changed rule set and changed DOM state
	// are evaluated afresh.
	refresh: () => void;
};

const PRESERVE_WHITESPACE_VALUES: ReadonlySet<string> = new Set([
	'pre',
	'pre-wrap',
	'break-spaces',
]);

export function whitespaceModeFor(cssValue: string): WhitespaceMode {
	if (PRESERVE_WHITESPACE_VALUES.has(cssValue)) {
		return 'preserve';
	}

	if (cssValue === 'pre-line') {
		return 'collapse-keep-newlines';
	}

	return 'collapse';
}

// Structural mirror of the discovery exclusions (dom-discovery.ts) without
// computed-style checks: the renderer must treat the same subtrees as
// intentionally untranslated when it accounts for the live children of a
// segment parent. Visibility-by-style can legitimately change between
// segmentation and apply, so it is deliberately not part of this predicate.
export function isExcludedForTranslation(element: Element): boolean {
	if (element.namespaceURI !== XHTML_NAMESPACE) {
		return true;
	}

	if (EXCLUDED_ELEMENTS.has(element.localName)) {
		return true;
	}

	if (
		element.hasAttribute(IGNORE_ATTRIBUTE) ||
		element.hasAttribute(HIDDEN_ATTRIBUTE) ||
		element.hasAttribute(INERT_ATTRIBUTE) ||
		isOwnedUiElement(element)
	) {
		return true;
	}

	return isEditingHost(element);
}

export function isEditingHost(element: Element): boolean {
	const contentEditable = element.getAttribute(CONTENTEDITABLE_ATTRIBUTE);

	return contentEditable !== null && contentEditable.trim().toLowerCase() !== 'false';
}

// Contenteditable is inherited, so an editing host is any element in the chain
// that turns editing on. Discovery skips those subtrees; a segment reaching
// apply inside one became editable after segmentation.
export function isWithinEditingHost(element: Element): boolean {
	for (let current: Element | null = element; current; current = current.parentElement) {
		if (isEditingHost(current)) {
			return true;
		}
	}

	return false;
}
