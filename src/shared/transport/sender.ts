export type RequestSender = {
	extensionId?: string;
	origin?: string;
	url?: string;
	tabId?: number;
	frameId?: number;
	documentId?: string;
};

export function normalizeMessageSender(raw: unknown): RequestSender | undefined {
	if (typeof raw !== 'object' || raw === null) {
		return undefined;
	}

	const candidate = raw as {
		id?: unknown;
		origin?: unknown;
		url?: unknown;
		tab?: { id?: unknown };
		frameId?: unknown;
		documentId?: unknown;
	};

	const sender: RequestSender = {};

	if (typeof candidate.id === 'string') {
		sender.extensionId = candidate.id;
	}

	if (typeof candidate.origin === 'string') {
		sender.origin = candidate.origin;
	}

	if (typeof candidate.url === 'string') {
		sender.url = candidate.url;
	}

	if (typeof candidate.frameId === 'number') {
		sender.frameId = candidate.frameId;
	}

	if (typeof candidate.documentId === 'string') {
		sender.documentId = candidate.documentId;
	}

	if (typeof candidate.tab?.id === 'number') {
		sender.tabId = candidate.tab.id;
	}

	return sender;
}

export function isInternalExtensionSender(sender: RequestSender | undefined): boolean {
	if (!sender || sender.extensionId !== browser.runtime.id) {
		return false;
	}

	// Both fields are set by the browser and cannot be forged by the caller. Content
	// scripts share the extension id but carry the host page origin and URL. `origin`
	// may legitimately differ from `url` (about:blank, sandboxed frames), so a present
	// origin is authoritative and must match; the URL is only a fallback for senders
	// that provide no origin at all.
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	if (sender.origin !== undefined) {
		return sender.origin === extensionOrigin;
	}

	return sender.url !== undefined && sender.url.startsWith(`${extensionOrigin}/`);
}

export function isContentScriptSender(sender: RequestSender | undefined): boolean {
	if (!sender || sender.tabId === undefined) {
		return false;
	}

	// An extension context hosted inside a tab (web-accessible iframe) also carries a
	// tabId but is an extension-internal context, not a content script.
	return !isInternalExtensionSender(sender);
}
