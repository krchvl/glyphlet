import { BLOCK_ELEMENTS, BLOCK_LEVEL_DISPLAYS } from '../element-policy';

export type RendererMutationContract = {
	isRendererManagedNode: (node: Node) => boolean;
	isExpectedRendererMutation: (record: MutationRecord) => boolean;
	takeOwnedDomTargets: () => ReadonlySet<Node>;
};

export type MutationBatch = {
	readonly changedTextNodes: readonly Text[];
	readonly addedNodes: readonly Node[];
	readonly removedNodes: readonly Node[];
	readonly visibilityChangedContainers: readonly Element[];
	readonly revealedContainers: readonly Element[];
	readonly languageChangedContainers: readonly Element[];
};

export type MutationHandlerCallbacks = {
	onBatch: (batch: MutationBatch) => void;
	onUrlChange: (previousUrl: string, currentUrl: string) => void;
};

// Structural stand-in for the window-qualified constructor: lib.dom declares
// MutationObserver as an ambient global, not as a Window property, so tests
// pass the constructor of their own JSDOM realm explicitly.
export type MutationObserverLike = new (callback: (records: MutationRecord[]) => void) => {
	observe: (target: Node, options: MutationObserverInit) => void;
	disconnect: () => void;
	takeRecords: () => MutationRecord[];
};

export type MutationHandlerOptions = {
	root: Element;
	view: Window;
	MutationObserver: MutationObserverLike;
	renderer: RendererMutationContract;
	callbacks: MutationHandlerCallbacks;
	urlChangeEventName?: string;
};

export type MutationHandler = {
	start: () => void;
	stop: () => void;
	runOwnedDomOperation: <T>(operation: () => T) => T;
	trackHiddenElements: (elements: readonly Element[]) => void;
};

export const DEFAULT_URL_CHANGE_EVENT_NAME = 'glyphlet:url-change';

// Hidden text-bearing elements discovered during scans are tracked here so a
// reveal driven by an ancestor's class or aria change can be detected. Hidden
// menus and panels are rare per page, so the set stays small; the cap keeps a
// pathological page from growing it without bound.
const TRACKED_HIDDEN_LIMIT = 256;

// Dispatched by the content runtime when it is fully destroyed, so the
// MAIN-world history hook can restore the wrapped history methods.
export const DEFAULT_HOOK_TEARDOWN_EVENT_NAME = 'glyphlet:history-hook-teardown';

// The DOM lib types these NodeList members loosely; cast once here.
function nodesOf(list: NodeList): readonly Node[] {
	return Array.from(list) as readonly Node[];
}

export function createMutationHandler(options: MutationHandlerOptions): MutationHandler {
	const { root, view, renderer, callbacks } = options;
	const MutationObserverCtor = options.MutationObserver;
	const urlChangeEventName = options.urlChangeEventName ?? DEFAULT_URL_CHANGE_EVENT_NAME;

	const pending: MutationRecord[] = [];
	let flushScheduled = false;
	let started = false;
	let lastUrl: string | null = null;
	const trackedHidden = new Set<Element>();

	const observer = new MutationObserverCtor((records: MutationRecord[]) => {
		pending.push(...records);
		scheduleFlush();
	});

	function trackHiddenElements(elements: readonly Element[]): void {
		if (trackedHidden.size >= TRACKED_HIDDEN_LIMIT) {
			pruneHiddenElements();
		}

		for (const element of elements) {
			if (!element.isConnected || !root.contains(element) || trackedHidden.has(element)) {
				continue;
			}

			if (trackedHidden.size >= TRACKED_HIDDEN_LIMIT) {
				continue;
			}

			trackedHidden.add(element);
		}
	}

	function pruneHiddenElements(): void {
		for (const element of trackedHidden) {
			if (!element.isConnected || !root.contains(element)) {
				trackedHidden.delete(element);
			}
		}
	}

	function start(): void {
		if (started) {
			return;
		}

		started = true;
		lastUrl = currentUrl();
		observer.observe(root, {
			childList: true,
			characterData: true,
			subtree: true,
			attributes: true,
			attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open', 'aria-expanded', 'lang'],
		});

		for (let ancestor = root.parentElement; ancestor; ancestor = ancestor.parentElement) {
			observer.observe(ancestor, { attributes: true, attributeFilter: ['lang'] });
		}

		view.addEventListener('popstate', handleUrlEvent);
		view.addEventListener('hashchange', handleUrlEvent);
		view.document.addEventListener(urlChangeEventName, handleUrlEvent);
	}

	function stop(): void {
		if (!started) {
			return;
		}

		started = false;
		observer.disconnect();
		pending.length = 0;
		trackedHidden.clear();
		view.removeEventListener('popstate', handleUrlEvent);
		view.removeEventListener('hashchange', handleUrlEvent);
		view.document.removeEventListener(urlChangeEventName, handleUrlEvent);
	}

	function currentUrl(): string {
		return view.location.href;
	}

	function handleUrlEvent(): void {
		detectUrlChange();
	}

	function detectUrlChange(): boolean {
		const current = currentUrl();

		if (lastUrl === null || current === lastUrl) {
			return false;
		}

		const previous = lastUrl;
		lastUrl = current;
		callbacks.onUrlChange(previous, current);
		return true;
	}

	function scheduleFlush(): void {
		if (flushScheduled) {
			return;
		}

		flushScheduled = true;
		queueMicrotask(() => {
			flushScheduled = false;
			flush();
		});
	}

	function flush(): void {
		detectUrlChange();

		const records = pending.splice(0);
		const batch = classifyRecords(records);

		const hasChanges =
			batch.changedTextNodes.length > 0 ||
			batch.addedNodes.length > 0 ||
			batch.removedNodes.length > 0 ||
			batch.visibilityChangedContainers.length > 0 ||
			batch.revealedContainers.length > 0 ||
			batch.languageChangedContainers.length > 0;

		if (hasChanges) {
			callbacks.onBatch(batch);
		}
	}

	type VisibilityState = 'shown' | 'hidden';

	const visibilityStates = new WeakMap<Element, VisibilityState>();

	function containsText(element: Element): boolean {
		return element.textContent !== null && element.textContent.trim() !== '';
	}

	function classifyRecords(records: readonly MutationRecord[]): MutationBatch {
		const changedTextNodes = new Set<Text>();
		const addedNodes = new Set<Node>();
		const removedNodes = new Set<Node>();
		const visibilityChangedContainers = new Set<Element>();
		const revealedContainers = new Set<Element>();
		const languageChangedContainers = new Set<Element>();
		const checkedVisibility = new Set<Element>();
		const styles = new Map<Element, CSSStyleDeclaration>();

		if (records.length > 0) {
			pruneHiddenElements();
		}

		function styleOf(element: Element): CSSStyleDeclaration {
			const cached = styles.get(element);
			if (cached) {
				return cached;
			}

			const style = view.getComputedStyle(element);
			styles.set(element, style);

			return style;
		}

		function visibilityStateOf(element: Element): VisibilityState {
			const style = styleOf(element);
			if (style.visibility === 'hidden' || style.visibility === 'collapse') {
				return 'hidden';
			}

			for (let current: Element | null = element; current; current = current.parentElement) {
				if (current.hasAttribute('hidden') || styleOf(current).display === 'none') {
					return 'hidden';
				}
			}

			return 'shown';
		}

		function resolveRescanContainer(element: Element): Element | null {
			for (let current: Element | null = element; current; current = current.parentElement) {
				if (current === root) {
					return root;
				}

				if (BLOCK_ELEMENTS.has(current.localName) || current.localName === 'button') {
					return current;
				}

				if (BLOCK_LEVEL_DISPLAYS.has(styleOf(current).display)) {
					return current;
				}
			}

			return null;
		}

		for (const record of records) {
			if (isWebsiteCharacterData(record)) {
				changedTextNodes.add(record.target as Text);
				continue;
			}

			if (record.type === 'attributes') {
				const target = record.target;

				if (target.nodeType !== Node.ELEMENT_NODE) {
					continue;
				}

				const element = target as Element;

				if (record.attributeName?.toLowerCase() === 'lang') {
					const container = element.contains(root) ? root : resolveRescanContainer(element);

					if (container) {
						languageChangedContainers.add(container);
					}

					continue;
				}

				if (checkedVisibility.has(element)) {
					continue;
				}

				checkedVisibility.add(element);
				const state = visibilityStateOf(element);
				const previousState = visibilityStates.get(element);
				visibilityStates.set(element, state);

				// The first observed mutation has no baseline: emit once for a
				// text-bearing element that is currently visible, so a reveal that
				// happens before any earlier hydration mutation is never missed.
				const revealWithoutBaseline =
					previousState === undefined && state === 'shown' && containsText(element);

				if (revealWithoutBaseline || (previousState !== undefined && previousState !== state)) {
					const container = resolveRescanContainer(element);

					if (container) {
						visibilityChangedContainers.add(container);
					}
				}

				// A tracked hidden element can be revealed by a change on an
				// ancestor (a class or aria flip that drives descendant CSS), so
				// the mutated element's own visibility is not enough: recheck
				// every tracked element inside the mutated subtree and rescan the
				// revealed one by itself — its region holds no applied content,
				// because it was hidden during every earlier scan.
				for (const tracked of trackedHidden) {
					if (element !== tracked && !element.contains(tracked)) {
						continue;
					}

					if (visibilityStateOf(tracked) !== 'shown') {
						continue;
					}

					trackedHidden.delete(tracked);

					const container = resolveRescanContainer(tracked);

					if (container) {
						revealedContainers.add(container);
					}
				}

				continue;
			}

			if (record.type !== 'childList') {
				continue;
			}

			for (const node of nodesOf(record.addedNodes)) {
				if (!isRendererOwnedNode(node)) {
					addedNodes.add(node);
				}
			}

			// Removals are reported regardless of ownership: a website removing
			// Glyphlet-owned content is a conflict the controller must see, and
			// Glyphlet's own writes never reach this path (owned operations drain
			// their records in the same task).
			for (const node of nodesOf(record.removedNodes)) {
				removedNodes.add(node);
			}
		}

		return {
			changedTextNodes: [...changedTextNodes],
			addedNodes: [...addedNodes],
			removedNodes: [...removedNodes],
			visibilityChangedContainers: [...visibilityChangedContainers],
			revealedContainers: [...revealedContainers],
			languageChangedContainers: [...languageChangedContainers],
		};
	}

	function isWebsiteCharacterData(record: MutationRecord): boolean {
		if (record.type !== 'characterData') {
			return false;
		}
		if (renderer.isExpectedRendererMutation(record)) {
			return false;
		}
		if (renderer.isRendererManagedNode(record.target)) {
			return false;
		}

		return record.target.nodeType === Node.TEXT_NODE;
	}

	function isRendererOwnedNode(node: Node): boolean {
		return renderer.isRendererManagedNode(node);
	}

	function runOwnedDomOperation<T>(operation: () => T): T {
		if (!started) {
			const unobserved = operation();

			renderer.takeOwnedDomTargets();
			return unobserved;
		}

		// Website changes queued before the operation are processed first, so
		// they are never swallowed by the drain below.
		flush();

		const result = operation();
		const drained = observer.takeRecords();
		const ownedTargets = renderer.takeOwnedDomTargets();

		for (const record of drained) {
			if (isOwnedRecord(record, ownedTargets)) {
				continue;
			}

			pending.push(record);
		}

		if (pending.length > 0) {
			flush();
		}

		return result;
	}

	// A drained record belongs to the operation only when every node it touches
	// was written by that operation. The operation reports the parents it
	// restructures alongside their children, so a target check alone would also
	// claim a sibling change that page code makes in the same task (a custom
	// element lifecycle callback) and silently drop it.
	function isOwnedRecord(record: MutationRecord, ownedTargets: ReadonlySet<Node>): boolean {
		if (record.type === 'characterData') {
			return renderer.isExpectedRendererMutation(record) || ownedTargets.has(record.target);
		}

		if (record.type === 'childList') {
			const touched = [...nodesOf(record.addedNodes), ...nodesOf(record.removedNodes)];

			return touched.length > 0 && touched.every((node) => ownedTargets.has(node));
		}

		return false;
	}

	return { start, stop, runOwnedDomOperation, trackHiddenElements };
}
