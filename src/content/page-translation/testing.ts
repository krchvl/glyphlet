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
