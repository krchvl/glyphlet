export type RendererMutationContract = {
	isRendererManagedNode: (node: Node) => boolean;
	isExpectedRendererMutation: (record: MutationRecord) => boolean;
	takeOwnedDomTargets: () => ReadonlySet<Node>;
};

export type MutationBatch = {
	readonly changedTextNodes: readonly Text[];
	readonly addedNodes: readonly Node[];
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
	urlChangeEventName?: string;
};

export type MutationHandler = {
	start: () => void;
	stop: () => void;
	runOwnedDomOperation: <T>(operation: () => T) => T;
};

export const DEFAULT_URL_CHANGE_EVENT_NAME = 'glyphlet:url-change';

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

	return { start, stop, runOwnedDomOperation };
}
