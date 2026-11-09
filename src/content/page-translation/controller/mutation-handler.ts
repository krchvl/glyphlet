// The mechanism side of dynamic-content handling (page-translation.md §9):
// observation, batching, owned-operation attribution and SPA URL signals.
// The page-translation controller owns the policy decisions on top of the
// classified batches (re-segmentation, invalidation, restoration).
//
// Ownership invariant: Glyphlet's own DOM writes are never reported as website
// changes, website changes are never silently dropped, and conflicting
// segments are left to the renderer's restoration checks.

export type RendererMutationContract = {
	isRendererManagedNode: (node: Node) => boolean;
	isExpectedRendererMutation: (record: MutationRecord) => boolean;
	takeOwnedDomTargets: () => ReadonlySet<Node>;
};

export type MutationBatch = {
	// External characterData changes on nodes the renderer does not own.
	readonly changedTextNodes: readonly Text[];
	// External added nodes, including moved nodes re-added elsewhere.
	readonly addedNodes: readonly Node[];
	// External removed nodes. The consumer checks connectivity: a node that is
	// still connected at flush time was moved, not removed.
	readonly removedNodes: readonly Node[];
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
	// The MAIN-world history hook dispatches this event; any runtime below the
	// world:'MAIN' support floor falls back to popstate/hashchange plus the URL
	// comparison performed on every batch.
	urlChangeEventName?: string;
};

export type MutationHandler = {
	start: () => void;
	stop: () => void;
	// Runs a synchronous renderer operation (apply/restore) without losing
	// website changes that happen in the same task: website mutations queued
	// before the operation are flushed first, the operation's own records are
	// drained and attributed via the renderer contract, and unexpected records
	// (for example from a custom element lifecycle callback) are classified as
	// website changes instead of being dropped.
	runOwnedDomOperation: <T>(operation: () => T) => T;
};

export const DEFAULT_URL_CHANGE_EVENT_NAME = 'glyphlet:url-change';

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

	const observer = new MutationObserverCtor((records: MutationRecord[]) => {
		pending.push(...records);
		scheduleFlush();
	});

	function start(): void {
		if (started) {
			return;
		}

		started = true;
		lastUrl = currentUrl();
		observer.observe(root, { childList: true, characterData: true, subtree: true });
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
			batch.removedNodes.length > 0;

		if (hasChanges) {
			callbacks.onBatch(batch);
		}
	}

	function classifyRecords(records: readonly MutationRecord[]): MutationBatch {
		const changedTextNodes = new Set<Text>();
		const addedNodes = new Set<Node>();
		const removedNodes = new Set<Node>();

		for (const record of records) {
			if (isWebsiteCharacterData(record)) {
				changedTextNodes.add(record.target as Text);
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

			for (const node of nodesOf(record.removedNodes)) {
				if (!isRendererOwnedNode(node)) {
					removedNodes.add(node);
				}
			}
		}

		return {
			changedTextNodes: [...changedTextNodes],
			addedNodes: [...addedNodes],
			removedNodes: [...removedNodes],
		};
	}

	function isWebsiteCharacterData(record: MutationRecord): boolean {
		if (record.type !== 'characterData') {
			return false;
		}

		// Glyphlet's own text updates match the renderer's tracked expectation.
		if (renderer.isExpectedRendererMutation(record)) {
			return false;
		}

		// A website edit inside renderer-owned content is a restoration conflict;
		// it must not be re-segmented into a new source segment.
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
			const owned =
				renderer.isExpectedRendererMutation(record) ||
				ownedTargets.has(record.target) ||
				nodesOf(record.addedNodes).some((node) => ownedTargets.has(node)) ||
				nodesOf(record.removedNodes).some((node) => ownedTargets.has(node));

			if (!owned) {
				pending.push(record);
			}
		}

		if (pending.length > 0) {
			flush();
		}

		return result;
	}

	return { start, stop, runOwnedDomOperation };
}
