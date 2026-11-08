import { JSDOM } from 'jsdom';

export function createTestDocument(bodyHtml: string, styles = ''): Document {
	const dom = new JSDOM(
		`<!doctype html><html><head><style>${styles}</style></head><body>${bodyHtml}</body></html>`,
	);
	return dom.window.document;
}
