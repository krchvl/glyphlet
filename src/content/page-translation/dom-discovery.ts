import {
	ARIA_HIDDEN_ATTRIBUTE,
	BLOCK_ELEMENTS,
	BLOCK_LEVEL_DISPLAYS,
	CONTENTEDITABLE_ATTRIBUTE,
	EXCLUDED_ELEMENTS,
	HIDDEN_ATTRIBUTE,
	IGNORE_ATTRIBUTE,
	INERT_ATTRIBUTE,
	INLINE_ALLOWLIST,
	LANG_ATTRIBUTE,
	TRANSPARENT_ELEMENTS,
	XHTML_NAMESPACE,
	whitespaceModeFor,
} from './element-policy';
import type { WhitespaceMode } from './element-policy';

export type TextToken = {
	kind: 'text';
	node: Text;
	startOffset: number;
	endOffset: number;
	text: string;
	whitespaceMode: WhitespaceMode;
};

export type InlineOpenToken = { kind: 'inline-open'; element: Element };

export type InlineCloseToken = { kind: 'inline-close'; element: Element };

export type RunToken = TextToken | InlineOpenToken | InlineCloseToken;

export type RunConflict = 'language' | 'structure';

export type TextRun = {
	container: Element;
	tokens: RunToken[];
	lang: string | null;
	conflicts: RunConflict[];
};

export type DiscoveryOptions = {
	signal?: AbortSignal;
	// Invoked once per skipped hidden element that carries meaningful text, so
	// callers can track content that may become visible later and must be
	// re-scanned when it does.
	onHiddenElement?: (element: Element) => void;
};

export function isMeaningfulText(text: string): boolean {
	return /\S/.test(text);
}

type LanguageState = { kind: 'explicit'; value: string } | { kind: 'unknown' };

const UNKNOWN_LANGUAGE: LanguageState = { kind: 'unknown' };

type RunBuffer = {
	container: Element;
	tokens: RunToken[];
	langState: LanguageState;
	conflicts: RunConflict[];
	suppressedLanguageSplits: number;
};

type ScopeKind = 'block' | 'inline' | 'passthrough';

type LanguageRegion = {
	buffer: RunBuffer;
	contentTokensAtEntry: number;
};

type ScopeEntry = {
	element: Element;
	kind: ScopeKind;
	pushedContainer: boolean;
	prevLangState: LanguageState | null;
	prevWhitespaceMode: WhitespaceMode;
	languageRegion: LanguageRegion | null;
};

type StyleSnapshot = {
	display: string;
	visibility: string;
	whiteSpace: string;
};

type StyleCache = { of: (element: Element) => StyleSnapshot };

function createStyleCache(root: Element): StyleCache {
	const view = root.ownerDocument.defaultView;

	if (!view || typeof view.getComputedStyle !== 'function') {
		const fallback: StyleSnapshot = {
			display: 'inline',
			visibility: 'visible',
			whiteSpace: 'normal',
		};
		return { of: () => fallback };
	}

	const cache = new WeakMap<Element, StyleSnapshot>();

	return {
		of(element: Element): StyleSnapshot {
			const cached = cache.get(element);
			if (cached) {
				return cached;
			}

			const computed = view.getComputedStyle(element);
			const snapshot: StyleSnapshot = {
				display: computed.display || 'inline',
				visibility: computed.visibility || 'visible',
				whiteSpace: computed.whiteSpace || 'normal',
			};
			cache.set(element, snapshot);
			return snapshot;
		},
	};
}

function languageStateForElement(element: Element): LanguageState | null {
	if (!element.hasAttribute(LANG_ATTRIBUTE)) {
		return null;
	}

	const value = element.getAttribute(LANG_ATTRIBUTE) ?? '';
	if (value.length === 0) {
		return UNKNOWN_LANGUAGE;
	}

	return { kind: 'explicit', value };
}

// The effective language metadata for an element: the nearest declared lang
// attribute on the element itself or an ancestor, or null when the nearest
// declaration is empty. Mirrors the traversal-time language state so apply-time
// freshness can detect a language change after segmentation.
export function resolveElementLanguage(element: Element): string | null {
	for (let current: Element | null = element; current; current = current.parentElement) {
		const state = languageStateForElement(current);

		if (state) {
			return languageStateValue(state);
		}
	}

	return null;
}

function languageStatesEqual(a: LanguageState, b: LanguageState): boolean {
	if (a.kind === 'unknown' || b.kind === 'unknown') {
		return a.kind === b.kind;
	}

	return a.value.toLowerCase() === b.value.toLowerCase();
}

function languageStateValue(state: LanguageState): string | null {
	return state.kind === 'explicit' ? state.value : null;
}

function isActiveContentEditable(element: Element): boolean {
	if (!element.hasAttribute(CONTENTEDITABLE_ATTRIBUTE)) {
		return false;
	}

	const value = (element.getAttribute(CONTENTEDITABLE_ATTRIBUTE) ?? '').trim().toLowerCase();
	return value !== 'false';
}

function isAriaHidden(element: Element): boolean {
	const value = (element.getAttribute(ARIA_HIDDEN_ATTRIBUTE) ?? '').trim().toLowerCase();
	return value === 'true';
}

function isExcludedElement(element: Element): boolean {
	if (EXCLUDED_ELEMENTS.has(element.localName)) {
		return true;
	}

	if (element.hasAttribute(IGNORE_ATTRIBUTE) || element.hasAttribute(INERT_ATTRIBUTE)) {
		return true;
	}

	return isActiveContentEditable(element) || isAriaHidden(element);
}

function isHiddenSubtree(element: Element, styles: StyleCache): boolean {
	if (element.hasAttribute(HIDDEN_ATTRIBUTE)) {
		return true;
	}

	return styles.of(element).display === 'none';
}

function isExcludedForTraversal(element: Element, styles: StyleCache): boolean {
	if (element.namespaceURI !== XHTML_NAMESPACE) {
		return true;
	}

	return isExcludedElement(element) || isHiddenSubtree(element, styles);
}

function isEligibleRoot(root: Element, styles: StyleCache): boolean {
	if (isExcludedForTraversal(root, styles)) {
		return false;
	}

	for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement) {
		if (isExcludedForTraversal(ancestor, styles)) {
			return false;
		}
	}

	return true;
}

function resolveInitialLanguageState(root: Element): LanguageState {
	for (let element: Element | null = root; element; element = element.parentElement) {
		const state = languageStateForElement(element);
		if (state) {
			return state;
		}
	}

	return UNKNOWN_LANGUAGE;
}

// Documents with an active design mode are editing hosts for their whole
// content (page-translation.md §11.2): discovery must not segment them.
export function isDocumentDesignModeActive(root: Element): boolean {
	return (root.ownerDocument?.designMode ?? '').toLowerCase() === 'on';
}

type BoundaryScanFrame = {
	element: Element;
	children: Element[];
	nextChildIndex: number;
	poisoned: boolean;
	resetsSerialization: boolean;
	serializedInline: boolean;
	langState: LanguageState;
};

function createBoundaryScanFrame(
	element: Element,
	inheritedLangState: LanguageState,
	styles: StyleCache,
	transparent: boolean,
): BoundaryScanFrame {
	const elementLangState = transparent ? null : languageStateForElement(element);
	const langState = elementLangState ?? inheritedLangState;
	const display = styles.of(element).display;
	const tagName = element.localName;
	const block =
		BLOCK_ELEMENTS.has(tagName) || BLOCK_LEVEL_DISPLAYS.has(display) || tagName === 'button';
	const langChanged =
		elementLangState !== null && !languageStatesEqual(elementLangState, inheritedLangState);
	const resetsSerialization = !transparent && display !== 'contents' && block;
	const serializedInline =
		!transparent &&
		display !== 'contents' &&
		!block &&
		!langChanged &&
		INLINE_ALLOWLIST.has(tagName);

	return {
		element,
		children: Array.from(element.children),
		nextChildIndex: 0,
		poisoned: false,
		resetsSerialization,
		serializedInline,
		langState,
	};
}

// An allowlisted inline element that contains an excluded descendant (for
// example <a><code>…</code></a>) cannot be serialized: the serializer has no
// representation for the excluded child, and the excluded boundary would
// conflict the entire run. Such an element is treated as a run boundary: its
// subtree is skipped and the surrounding text translates on its own.
function collectInlineBoundaryElements(root: Element, styles: StyleCache): Set<Element> {
	const boundaries = new Set<Element>();
	const stack: BoundaryScanFrame[] = [
		{
			element: root,
			children: Array.from(root.children),
			nextChildIndex: 0,
			poisoned: false,
			resetsSerialization: false,
			serializedInline: false,
			langState: resolveInitialLanguageState(root),
		},
	];

	while (stack.length > 0) {
		const frame = stack[stack.length - 1];
		if (!frame) {
			break;
		}

		if (frame.nextChildIndex < frame.children.length) {
			const child = frame.children[frame.nextChildIndex];
			frame.nextChildIndex += 1;

			if (!child) {
				continue;
			}

			const transparent = TRANSPARENT_ELEMENTS.has(child.localName);

			if (!transparent && (child.namespaceURI !== XHTML_NAMESPACE || isExcludedElement(child))) {
				frame.poisoned = true;
				continue;
			}

			if (!transparent && isHiddenSubtree(child, styles)) {
				continue;
			}

			stack.push(createBoundaryScanFrame(child, frame.langState, styles, transparent));

			continue;
		}

		stack.pop();

		if (frame.serializedInline && frame.poisoned) {
			boundaries.add(frame.element);
		}

		const parent = stack[stack.length - 1];
		if (parent && frame.poisoned && !frame.resetsSerialization) {
			parent.poisoned = true;
		}
	}

	return boundaries;
}

// TODO: Chunk large-document traversal across tasks once the scheduler integration
// defines backpressure requirements (page-translation.md §6.4); the synchronous pass
// cannot be interrupted mid-flight, so the signal is honored before the traversal only.
export function discoverTextRuns(root: Element, options: DiscoveryOptions = {}): TextRun[] {
	options.signal?.throwIfAborted();

	if (isDocumentDesignModeActive(root)) {
		return [];
	}

	const styles = createStyleCache(root);
	if (!isEligibleRoot(root, styles)) {
		return [];
	}

	const inlineBoundaries = collectInlineBoundaryElements(root, styles);
	const boundaryElements: Element[] = [];
	const reportedHiddenElements = new Set<Element>();

	function reportHiddenElement(element: Element): void {
		if (!options.onHiddenElement) {
			return;
		}

		if (reportedHiddenElements.has(element) || !isMeaningfulText(element.textContent ?? '')) {
			return;
		}

		reportedHiddenElements.add(element);
		options.onHiddenElement(element);
	}

	const walker = root.ownerDocument.createTreeWalker(
		root,
		NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
		{
			acceptNode(node: Node): number {
				if (node.nodeType !== Node.ELEMENT_NODE) {
					return NodeFilter.FILTER_ACCEPT;
				}

				const element = node as Element;
				if (TRANSPARENT_ELEMENTS.has(element.localName)) {
					return NodeFilter.FILTER_SKIP;
				}

				if (element.namespaceURI !== XHTML_NAMESPACE || isExcludedElement(element)) {
					if (isAriaHidden(element)) {
						reportHiddenElement(element);
					}

					boundaryElements.push(element);
					return NodeFilter.FILTER_REJECT;
				}

				if (isHiddenSubtree(element, styles)) {
					reportHiddenElement(element);
					return NodeFilter.FILTER_REJECT;
				}

				if (inlineBoundaries.has(element)) {
					boundaryElements.push(element);
					return NodeFilter.FILTER_REJECT;
				}

				return NodeFilter.FILTER_ACCEPT;
			},
		},
	);

	let currentLangState = resolveInitialLanguageState(root);
	let currentWhitespaceMode = whitespaceModeFor(styles.of(root).whiteSpace);

	const containerStack: Element[] = [root];
	const scopeStack: ScopeEntry[] = [];
	const inlineStack: Element[] = [];
	const bufferStack: RunBuffer[] = [];
	const abandonedInlineElements = new Set<Element>();
	const runs: TextRun[] = [];

	function topBuffer(): RunBuffer | undefined {
		return bufferStack[bufferStack.length - 1];
	}

	function topContainer(): Element {
		const container = containerStack[containerStack.length - 1];
		if (!container) {
			throw new Error('Discovery invariant broken: the container stack is empty.');
		}

		return container;
	}

	function resolveContainer(node: Node): Element {
		for (let parent = node.parentElement; parent; parent = parent.parentElement) {
			if (containerStack.includes(parent)) {
				return parent;
			}
		}

		return topContainer();
	}

	function hasRunContent(buffer: RunBuffer): boolean {
		return buffer.tokens.some((token) => token.kind === 'text' && isMeaningfulText(token.text));
	}

	function countContentTokens(buffer: RunBuffer): number {
		return buffer.tokens.reduce(
			(count, token) => (token.kind === 'text' && isMeaningfulText(token.text) ? count + 1 : count),
			0,
		);
	}

	function toRun(buffer: RunBuffer): TextRun {
		return {
			container: buffer.container,
			tokens: buffer.tokens,
			lang: buffer.conflicts.includes('language') ? null : languageStateValue(buffer.langState),
			conflicts: [...buffer.conflicts],
		};
	}

	function closeBuffer(buffer: RunBuffer): void {
		if (topBuffer() !== buffer) {
			throw new Error('Discovery invariant broken: closing a non-top buffer.');
		}

		bufferStack.pop();
		if (hasRunContent(buffer)) {
			runs.push(toRun(buffer));
		}
	}

	function addConflict(buffer: RunBuffer, conflict: RunConflict): void {
		if (!buffer.conflicts.includes(conflict)) {
			buffer.conflicts.push(conflict);
		}
	}

	function handleBoundary(): void {
		const buffer = topBuffer();

		if (inlineStack.length > 0) {
			if (buffer) {
				addConflict(buffer, 'structure');
			}
			return;
		}

		if (buffer) {
			closeBuffer(buffer);
		}
	}

	function isInlineTokenOf(token: RunToken, element: Element): boolean {
		return (
			(token.kind === 'inline-open' || token.kind === 'inline-close') && token.element === element
		);
	}

	function detachInlineSerialization(element: Element): void {
		for (const buffer of bufferStack) {
			buffer.tokens = buffer.tokens.filter((token) => !isInlineTokenOf(token, element));
		}
	}

	function abandonSerializedInlineScopes(): void {
		while (inlineStack.length > 0) {
			const inlineElement = inlineStack[inlineStack.length - 1];
			if (!inlineElement) {
				return;
			}

			while (scopeStack.length > 0) {
				const top = scopeStack[scopeStack.length - 1];
				if (!top || top.element === inlineElement) {
					break;
				}

				exitScope();
			}

			exitScope();

			// The detached tokens leave the surviving text without its recorded
			// inline ancestors, so the renderer could never map a translation
			// back onto this run. Flagging keeps it out of translation instead
			// of producing segments that are rejected at apply time.
			abandonedInlineElements.add(inlineElement);
			for (const buffer of bufferStack) {
				if (buffer.tokens.some((token) => isInlineTokenOf(token, inlineElement))) {
					addConflict(buffer, 'structure');
				}
			}

			detachInlineSerialization(inlineElement);
		}
	}

	function createBuffer(sourceNode: Node): RunBuffer {
		return {
			container: resolveContainer(sourceNode),
			tokens: [],
			langState: currentLangState,
			conflicts: [],
			suppressedLanguageSplits: 0,
		};
	}

	function splitBufferAtLanguageChange(buffer: RunBuffer, trigger: TextToken): RunBuffer {
		const migrated: RunToken[] = [];

		while (buffer.tokens.length > 0) {
			const last = buffer.tokens[buffer.tokens.length - 1];
			if (!last) {
				break;
			}

			const migratable =
				last.kind === 'inline-open' || (last.kind === 'text' && !isMeaningfulText(last.text));
			if (!migratable) {
				break;
			}

			migrated.unshift(last);
			buffer.tokens.pop();
		}

		closeBuffer(buffer);

		const next = createBuffer(trigger.node);
		next.tokens.push(...migrated);
		bufferStack.push(next);
		return next;
	}

	function attachToken(token: RunToken, sourceNode: Node): void {
		let buffer = topBuffer();
		if (!buffer) {
			buffer = createBuffer(sourceNode);
			bufferStack.push(buffer);
		}

		if (crossesPassthroughScope(buffer) || crossesAbandonedSerialization(buffer, sourceNode)) {
			addConflict(buffer, 'structure');
		}

		if (
			token.kind === 'text' &&
			isMeaningfulText(token.text) &&
			buffer.suppressedLanguageSplits === 0 &&
			!languageStatesEqual(currentLangState, buffer.langState)
		) {
			buffer = splitBufferAtLanguageChange(buffer, token);
		}

		buffer.tokens.push(token);
	}

	// Non-serializable inline elements (passthrough scopes) sit between the run
	// container and the text in the real DOM but are absent from the token
	// stream, so the renderer's ancestor-chain validation could never match a
	// run that crosses one. Lang containers are excluded: they are their own
	// run containers or tracked through the language conflict machinery.
	function crossesPassthroughScope(buffer: RunBuffer): boolean {
		for (let index = scopeStack.length - 1; index >= 0; index -= 1) {
			const entry = scopeStack[index]!;
			if (entry.kind !== 'passthrough' || entry.pushedContainer) {
				continue;
			}

			return entry.element !== buffer.container && buffer.container.contains(entry.element);
		}

		return false;
	}

	// Text attached after its inline serialization was abandoned still sits
	// inside the abandoned element's subtree; its real parent chain contains an
	// element that no longer takes part in the token stream.
	function crossesAbandonedSerialization(buffer: RunBuffer, sourceNode: Node): boolean {
		for (
			let parent = sourceNode.parentElement;
			parent && parent !== buffer.container;
			parent = parent.parentElement
		) {
			if (abandonedInlineElements.has(parent)) {
				return true;
			}
		}

		return false;
	}

	function enterScope(
		element: Element,
		kind: ScopeKind,
		pushedContainer: boolean,
		languageRegion: LanguageRegion | null,
	): void {
		const elementLangState = languageStateForElement(element);
		const prevLangState = elementLangState ? currentLangState : null;
		if (elementLangState) {
			currentLangState = elementLangState;
		}

		const prevWhitespaceMode = currentWhitespaceMode;
		currentWhitespaceMode = whitespaceModeFor(styles.of(element).whiteSpace);

		scopeStack.push({
			element,
			kind,
			pushedContainer,
			prevLangState,
			prevWhitespaceMode,
			languageRegion,
		});
	}

	function exitScope(): void {
		const entry = scopeStack.pop();
		if (!entry) {
			throw new Error('Discovery invariant broken: the scope stack is empty.');
		}

		if (entry.languageRegion) {
			const region = entry.languageRegion;
			if (countContentTokens(region.buffer) > region.contentTokensAtEntry) {
				addConflict(region.buffer, 'language');
			}
			region.buffer.suppressedLanguageSplits -= 1;
		}

		if (entry.kind === 'inline') {
			if (inlineStack[inlineStack.length - 1] !== entry.element) {
				throw new Error('Discovery invariant broken: inline elements closed out of order.');
			}

			inlineStack.pop();
			attachToken({ kind: 'inline-close', element: entry.element }, entry.element);
		}

		if (entry.pushedContainer) {
			const buffer = topBuffer();
			if (buffer && buffer.container === entry.element) {
				closeBuffer(buffer);
			}

			containerStack.pop();
		}

		if (entry.prevLangState) {
			currentLangState = entry.prevLangState;
		}
		currentWhitespaceMode = entry.prevWhitespaceMode;
	}

	function syncScopes(node: Node): void {
		const ancestors = new Set<Element>();
		for (let parent = node.parentElement; parent; parent = parent.parentElement) {
			ancestors.add(parent);
			if (parent === root) {
				break;
			}
		}

		while (scopeStack.length > 0) {
			const top = scopeStack[scopeStack.length - 1];
			if (!top || ancestors.has(top.element)) {
				break;
			}

			exitScope();
		}
	}

	function drainBoundaryEvents(): void {
		while (boundaryElements.length > 0) {
			const element = boundaryElements.shift();
			if (!element) {
				continue;
			}

			syncScopes(element);
			handleBoundary();
		}
	}

	function processElement(element: Element): void {
		const style = styles.of(element);
		const tagName = element.localName;

		if (tagName === 'br') {
			handleBoundary();
			return;
		}

		const block =
			BLOCK_ELEMENTS.has(tagName) ||
			BLOCK_LEVEL_DISPLAYS.has(style.display) ||
			tagName === 'button';

		if (block && style.display !== 'contents' && inlineStack.length > 0) {
			abandonSerializedInlineScopes();
		}

		const insideSerializedInline = inlineStack.length > 0;
		const elementLangState = languageStateForElement(element);
		const langChanged =
			elementLangState !== null && !languageStatesEqual(elementLangState, currentLangState);

		let languageRegion: LanguageRegion | null = null;
		if (langChanged && insideSerializedInline) {
			const buffer = topBuffer();
			if (buffer) {
				buffer.suppressedLanguageSplits += 1;
				languageRegion = { buffer, contentTokensAtEntry: countContentTokens(buffer) };
			}
		}

		if (style.display === 'contents') {
			let pushedContainer = false;
			if (langChanged && !insideSerializedInline) {
				containerStack.push(element);
				pushedContainer = true;
			}
			enterScope(element, 'passthrough', pushedContainer, languageRegion);
			return;
		}

		let pushedContainer = false;

		if (block) {
			handleBoundary();
			containerStack.push(element);
			pushedContainer = true;
		} else if (langChanged) {
			containerStack.push(element);
			pushedContainer = true;
		}

		// A block-level element from the allowlist pushes itself as a run
		// container; serializing it into the parent run as well would couple the
		// parent run to a container owned by another run, which can never be
		// rebuilt. Its text is translated through its own container instead.
		const serializedInline = !block && !langChanged && INLINE_ALLOWLIST.has(tagName);
		enterScope(
			element,
			serializedInline ? 'inline' : 'passthrough',
			pushedContainer,
			languageRegion,
		);

		if (serializedInline) {
			attachToken({ kind: 'inline-open', element }, element);
			inlineStack.push(element);
		}
	}

	function processText(text: Text): void {
		const parent = text.parentElement;
		if (!parent) {
			return;
		}

		const parentStyle = styles.of(parent);
		if (parentStyle.visibility === 'hidden' || parentStyle.visibility === 'collapse') {
			reportHiddenElement(parent);
			return;
		}

		attachToken(
			{
				kind: 'text',
				node: text,
				startOffset: 0,
				endOffset: text.data.length,
				text: text.data,
				whitespaceMode: whitespaceModeFor(parentStyle.whiteSpace),
			},
			text,
		);
	}

	let current: Node | null = null;
	while ((current = walker.nextNode()) !== null) {
		drainBoundaryEvents();
		syncScopes(current);

		if (current.nodeType === Node.ELEMENT_NODE) {
			processElement(current as Element);
		} else {
			processText(current as Text);
		}
	}

	drainBoundaryEvents();
	while (scopeStack.length > 0) {
		exitScope();
	}

	const finalBuffer = topBuffer();
	if (finalBuffer) {
		closeBuffer(finalBuffer);
	}

	return runs;
}
