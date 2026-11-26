import { JSDOM } from 'jsdom';

export function createTestDocument(
	bodyHtml: string,
	styles = '',
	url = 'https://page.example/article',
): Document {
	const dom = new JSDOM(
		`<!doctype html><html><head><style>${styles}</style></head><body>${bodyHtml}</body></html>`,
		{ url },
	);
	return dom.window.document;
}

// Each test document lives in its own jsdom realm, and a realm rejects an Event constructed by
// another window, so events dispatched into a test document have to come from that document's view.
export function createDocumentEvent(document: Document, type: string): Event {
	const view = document.defaultView;

	if (view === null) {
		throw new Error(`Test document has no window to create "${type}" with.`);
	}

	return new view.CustomEvent(type);
}
