import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isContentScriptSender, isInternalExtensionSender, normalizeMessageSender } from './sender';

// The guard compares against the extension origin computed from runtime.getURL.
// The stub pins that origin to a special-scheme URL so the assertions do not
// depend on how the environment's URL parser treats extension schemes.
const STUB_EXTENSION_ORIGIN = 'https://glyphlet.example';

function extensionOrigin(): string {
	return new URL(browser.runtime.getURL('/offscreen.html')).origin;
}

describe('normalizeMessageSender', () => {
	it('maps the real runtime.MessageSender shape onto the transport sender', () => {
		const raw = {
			id: 'extension-id',
			origin: 'https://page.example',
			url: 'https://page.example/article',
			tab: { id: 42 },
			frameId: 3,
		};

		expect(normalizeMessageSender(raw)).toEqual({
			extensionId: 'extension-id',
			origin: 'https://page.example',
			url: 'https://page.example/article',
			tabId: 42,
			frameId: 3,
		});
	});

	it('keeps fields optional when the browser sender omits them', () => {
		expect(normalizeMessageSender({ id: 'extension-id' })).toEqual({ extensionId: 'extension-id' });
		expect(
			normalizeMessageSender({ origin: 'chrome-extension://x', url: 'chrome-extension://x/' }),
		).toEqual({
			origin: 'chrome-extension://x',
			url: 'chrome-extension://x/',
		});
		expect(normalizeMessageSender({ tab: {} })).toEqual({});
	});

	it('ignores wrongly typed fields', () => {
		const raw = {
			id: 42,
			origin: null,
			url: true,
			tab: { id: '42' },
			frameId: '3',
		};

		expect(normalizeMessageSender(raw)).toEqual({});
	});

	it('returns undefined for non-object senders', () => {
		expect(normalizeMessageSender(undefined)).toBeUndefined();
		expect(normalizeMessageSender(null)).toBeUndefined();
		expect(normalizeMessageSender('sender')).toBeUndefined();
		expect(normalizeMessageSender(42)).toBeUndefined();
	});
});

describe('isInternalExtensionSender', () => {
	beforeEach(() => {
		vi.spyOn(browser.runtime, 'getURL').mockReturnValue(`${STUB_EXTENSION_ORIGIN}/offscreen.html`);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('accepts extension-internal senders by matching origin', () => {
		expect(
			isInternalExtensionSender({
				extensionId: browser.runtime.id,
				origin: extensionOrigin(),
				url: `${extensionOrigin()}/background.js`,
			}),
		).toBe(true);
	});

	it('falls back to the URL only when the sender provides no origin', () => {
		expect(
			isInternalExtensionSender({
				extensionId: browser.runtime.id,
				url: `${extensionOrigin()}/popup.html`,
			}),
		).toBe(true);
	});

	it('rejects an opaque origin even when the URL is internal', () => {
		expect(
			isInternalExtensionSender({
				extensionId: browser.runtime.id,
				origin: 'null',
				url: `${extensionOrigin()}/popup.html`,
			}),
		).toBe(false);
	});

	it('rejects contradictory senders with a trusted URL but a foreign origin', () => {
		expect(
			isInternalExtensionSender({
				extensionId: browser.runtime.id,
				origin: 'https://unrelated.example',
				url: `${extensionOrigin()}/popup.html`,
			}),
		).toBe(false);
	});

	it('rejects content-script senders that share the extension id', () => {
		expect(
			isInternalExtensionSender({
				extensionId: browser.runtime.id,
				origin: 'https://page.example',
				url: 'https://page.example/article',
			}),
		).toBe(false);
	});

	it('rejects senders from other extensions and missing senders', () => {
		expect(
			isInternalExtensionSender({
				extensionId: 'another-extension',
				origin: 'chrome-extension://another-extension',
				url: 'chrome-extension://another-extension/popup.html',
			}),
		).toBe(false);
		expect(isInternalExtensionSender(undefined)).toBe(false);
	});
});

describe('isContentScriptSender', () => {
	beforeEach(() => {
		vi.spyOn(browser.runtime, 'getURL').mockReturnValue(`${STUB_EXTENSION_ORIGIN}/offscreen.html`);
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('accepts a sender from a tab with a page origin', () => {
		expect(
			isContentScriptSender({
				extensionId: browser.runtime.id,
				origin: 'https://page.example',
				url: 'https://page.example/article',
				tabId: 7,
			}),
		).toBe(true);
	});

	it('rejects a tab-hosted extension context (web-accessible iframe)', () => {
		expect(
			isContentScriptSender({
				extensionId: browser.runtime.id,
				origin: extensionOrigin(),
				url: `${extensionOrigin()}/popup.html`,
				tabId: 7,
			}),
		).toBe(false);
	});

	it('rejects page-origin senders without a tab (extension workers, external pages)', () => {
		expect(
			isContentScriptSender({
				extensionId: browser.runtime.id,
				origin: 'https://page.example',
			}),
		).toBe(false);
	});

	it('rejects undefined senders', () => {
		expect(isContentScriptSender(undefined)).toBe(false);
	});
});
