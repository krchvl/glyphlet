// Glyphlet's own page-injected UI (the element picker) lives in a Shadow DOM
// host that must never take part in discovery. The `data-glyphlet-ignore`
// attribute alone is page-mutable, so the host and its shadow root are also
// tracked here and checked structurally.
const ownedRoots = new WeakSet<Element>();

export function registerOwnedUiElement(element: Element): void {
	ownedRoots.add(element);
}

export function unregisterOwnedUiElement(element: Element): void {
	ownedRoots.delete(element);
}

export function isOwnedUiElement(element: Element): boolean {
	if (ownedRoots.has(element)) {
		return true;
	}

	const root = element.getRootNode();

	return root instanceof ShadowRoot && ownedRoots.has(root.host);
}
