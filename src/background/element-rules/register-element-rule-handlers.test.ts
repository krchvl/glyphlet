import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createMessageRouter } from '@/background/message-router';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import { createDocumentSessionRegistry } from '@/background/ui/document-session-registry';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import type { RequestSender } from '@/shared/transport';
import { ELEMENT_RULES_STORAGE_KEY } from '@/shared/site-element-rules';

import { registerElementRuleHandlers } from './register-element-rule-handlers';

const { tabSend } = vi.hoisted(() => ({ tabSend: vi.fn() }));

vi.mock('@/shared/transport/tab-routing', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/shared/transport/tab-routing')>();

	return {
		...actual,
		createTabTransport: () => ({ send: tabSend, publish: vi.fn(), destroy: vi.fn() }),
	};
});

const SESSION_ID = 'session-1';

function internalSender(): RequestSender {
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	return { extensionId: browser.runtime.id, origin: extensionOrigin };
}

function contentSender(overrides: Partial<RequestSender> = {}): RequestSender {
	return {
		extensionId: browser.runtime.id,
		origin: 'https://page.example',
		url: 'https://page.example/article',
		tabId: 7,
		frameId: 0,
		...overrides,
	};
}

async function harness() {
	const sessions = createDocumentSessionRegistry(null);

	await sessions.register(7, { sessionId: SESSION_ID });

	const pickerRun = vi.fn((message: unknown) => message);

	tabSend.mockImplementation(async (type: string, payload: unknown) => {
		pickerRun({ type, payload });

		return { active: true };
	});

	const bus = createMemoryBus();
	const router = createMessageRouter({
		channel: bus.connect(),
		senderPolicy: createBackgroundSenderPolicy(),
	});
	const openPopup = vi.fn(async () => undefined);

	registerElementRuleHandlers(router, { sessions, openPopup });

	const internal = createTransport(bus.connect({ sender: internalSender() }));
	const content = createTransport(bus.connect({ sender: contentSender() }));

	return { bus, router, internal, content, pickerRun, sessions, openPopup };
}

beforeEach(() => {
	fakeBrowser.reset();
	tabSend.mockReset();
});

describe('registerElementRuleHandlers', () => {
	it('stores a rule for the requested origin and lists it back', async () => {
		const { internal } = await harness();

		const saved = await internal.send('elementRule.save', {
			origin: 'https://page.example',
			selector: 'nav',
			label: 'Navigation · nav',
		});

		expect(saved.rule.selector).toBe('nav');
		expect(saved.rules).toHaveLength(1);

		const listed = await internal.send('elementRule.list', { origin: 'https://page.example' });

		expect(listed.rules.map((rule) => rule.selector)).toEqual(['nav']);

		const other = await internal.send('elementRule.list', { origin: 'https://other.example' });

		expect(other.rules).toEqual([]);
	});

	it('toggles and removes rules, refusing an unknown id', async () => {
		const { internal } = await harness();
		const saved = await internal.send('elementRule.save', {
			origin: 'https://page.example',
			selector: '#ad',
			label: 'ad',
		});

		const toggled = await internal.send('elementRule.toggle', {
			origin: 'https://page.example',
			id: saved.rule.id,
			enabled: false,
		});

		expect(toggled.rules[0]?.enabled).toBe(false);

		await expect(
			internal.send('elementRule.toggle', {
				origin: 'https://page.example',
				id: 'missing',
				enabled: true,
			}),
		).rejects.toMatchObject({ code: 'RESOURCE_UNAVAILABLE' });

		const removed = await internal.send('elementRule.remove', {
			origin: 'https://page.example',
			id: saved.rule.id,
		});

		expect(removed.rules).toEqual([]);
		expect(fakeBrowser.storage.local.get).toBeDefined();
	});

	it('rejects an empty selector', async () => {
		const { internal } = await harness();

		await expect(
			internal.send('elementRule.save', {
				origin: 'https://page.example',
				selector: '   ',
				label: 'blank',
			}),
		).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
	});

	it('refuses to store rules for a page origin that is not a site', async () => {
		const { internal } = await harness();

		await expect(internal.send('elementRule.list', { origin: '__proto__' })).rejects.toMatchObject({
			code: 'INVALID_PAYLOAD',
		});
	});

	it('starts the picker in the document session the popup is acting on', async () => {
		const { internal, pickerRun } = await harness();

		const result = await internal.send('ui.elementPicker.start', {
			expectedTabId: 7,
			sessionId: SESSION_ID,
		});

		expect(result).toEqual({ started: true });
		expect(pickerRun).toHaveBeenCalledWith({
			type: 'elementPicker.run',
			payload: { tabId: 7, sessionId: SESSION_ID, action: 'start' },
		});

		await expect(
			internal.send('ui.elementPicker.start', { expectedTabId: 7, sessionId: 'stale' }),
		).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
	});

	it('stores a capture under the sender origin, not a payload field', async () => {
		const { content } = await harness();

		const saved = await content.send('elementPicker.capture', {
			sessionId: SESSION_ID,
			selector: '#comments',
			label: 'Comments · div',
			matches: 3,
		});

		expect(saved.origin).toBe('https://page.example');
		expect(saved.rule.selector).toBe('#comments');

		const stored = await fakeBrowser.storage.local.get(ELEMENT_RULES_STORAGE_KEY);

		expect(Object.keys(stored[ELEMENT_RULES_STORAGE_KEY] as object)).toEqual([
			'https://page.example',
		]);
	});

	it('refuses a capture from a session the registry does not know', async () => {
		const { content } = await harness();

		await expect(
			content.send('elementPicker.capture', {
				sessionId: 'stale',
				selector: '#comments',
				label: 'Comments',
				matches: 1,
			}),
		).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
	});

	it('reopens the popup of the picked tab after a capture', async () => {
		const { content, openPopup } = await harness();

		await content.send('elementPicker.capture', {
			sessionId: SESSION_ID,
			selector: '#comments',
			label: 'Comments · div',
			matches: 1,
		});

		expect(openPopup).toHaveBeenCalledExactlyOnceWith(7);
	});

	it('keeps the stored rule when the popup cannot be reopened', async () => {
		const { content, openPopup } = await harness();

		openPopup.mockRejectedValue(new Error('no window'));

		const saved = await content.send('elementPicker.capture', {
			sessionId: SESSION_ID,
			selector: '#comments',
			label: 'Comments · div',
			matches: 1,
		});

		expect(saved.rule.selector).toBe('#comments');
	});
});
