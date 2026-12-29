// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

import { createTestDocument } from '../testing';

import { ELEMENT_RULES_STORAGE_KEY } from '@/shared/site-element-rules';

import {
	createPageTranslationRuntime,
	readOriginElementRules,
	subscribeOriginElementRules,
} from './content-wiring';

const SESSION_ID = 'session-1';

// A runtime keeps a MutationObserver on `document`. It lives as long as the document does, so a
// test that creates one and never disposes it leaves an observer behind that keeps translating
// whatever the next file renders into the same document.
const runtimes: Array<() => void> = [];

function startRuntime(
	...args: Parameters<typeof createPageTranslationRuntime>
): ReturnType<typeof createPageTranslationRuntime> {
	const runtime = createPageTranslationRuntime(...args);

	runtimes.push(runtime.dispose);

	return runtime;
}

afterEach(() => {
	for (const dispose of runtimes.splice(0)) {
		dispose();
	}
});

function createFakeContent() {
	const handlers = new Map<string, (payload: unknown) => unknown>();
	const sends: Array<{ type: string; payload: unknown; options?: { requestId?: string } }> = [];

	const send = vi.fn(async (type: string, payload: unknown, options?: { requestId?: string }) => {
		sends.push({ type, payload, options });
		return {
			translatedText: 'Traducido.',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			route: { languages: ['en', 'es'], modelIds: ['en-es'] },
		};
	});

	const registration = {
		registerHandler: vi.fn((type: string, handler: (payload: unknown) => unknown) => {
			handlers.set(type, handler);

			return () => handlers.delete(type);
		}),
	};

	// The fake mirrors the real registration surface; the cast keeps the mock
	// free of the real generic signature.
	const typedRegistration = registration as unknown as Parameters<
		typeof createPageTranslationRuntime
	>[0];

	return { send, typedRegistration, registration, handlers, sends };
}

describe('createPageTranslationRuntime', () => {
	it('registers the content-side page handlers', () => {
		const { typedRegistration, handlers } = createFakeContent();

		startRuntime(typedRegistration, vi.fn(), SESSION_ID);

		expect(handlers.has('translation.restore')).toBe(true);
		expect(handlers.has('translation.resolveSource')).toBe(true);
		expect(handlers.has('translation.startPage')).toBe(true);
		expect(handlers.has('translation.stateQuery')).toBe(true);
		expect(handlers.has('translation.stopPage')).toBe(true);
		expect(typedRegistration.registerHandler).toHaveBeenCalledTimes(5);
	});

	it('maps a full restoration to restored:true', () => {
		const { typedRegistration, handlers } = createFakeContent();

		startRuntime(typedRegistration, vi.fn(), SESSION_ID);

		const handler = handlers.get('translation.restore')!;

		expect(handler({ sessionId: SESSION_ID })).toEqual({ restored: true });
	});

	it('rejects a request from a different document session', () => {
		const { typedRegistration, handlers } = createFakeContent();

		startRuntime(typedRegistration, vi.fn(), SESSION_ID);

		const handler = handlers.get('translation.startPage')!;

		expect(() =>
			handler({
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sessionId: 'stale-session',
			}),
		).toThrow(expect.objectContaining({ code: 'STALE_DOCUMENT_SESSION' }));
	});

	it('wires the requestId through to translation.start sends', () => {
		document.body.innerHTML = '<p id="wired">Hello world.</p>';
		const { send, typedRegistration, sends } = createFakeContent();
		const runtime = startRuntime(typedRegistration, send, SESSION_ID);

		runtime.start('en', 'es');

		const startSend = sends.find((entry) => entry.type === 'translation.start');

		expect(startSend).toBeDefined();
		expect(startSend!.options?.requestId).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('keys the started run by the dictionary version the background reported', async () => {
		document.body.innerHTML = `
<div id="page-root">
	<p id="wired">Hello world.</p>
</div>
`;
		const { typedRegistration, handlers } = createFakeContent();
		const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
		const versions: Array<string | undefined> = [];

		// The background answers with the rules it actually translated against, which is the version
		// the page has to store the output under.
		let serving: string | undefined = 'aaaaaaaaaaaaaaaa';

		const send = vi.fn(async (type: string) => {
			if (type !== 'translation.start') {
				return undefined;
			}

			versions.push(serving);

			return {
				translatedText: 'Traducido.',
				sourceLanguage: 'en',
				targetLanguage: 'es',
				route: { languages: ['en', 'es'], modelIds: ['en-es'] },
				dictionaryFingerprint: serving,
			};
		});

		startRuntime(typedRegistration, send as never, SESSION_ID);

		const start = handlers.get('translation.startPage')!;
		const restore = handlers.get('translation.restore')!;
		const startUnder = (dictionaryFingerprint: string) =>
			start({
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sessionId: SESSION_ID,
				dictionaryFingerprint,
			});

		startUnder('aaaaaaaaaaaaaaaa');
		await settle();

		expect(versions).toEqual(['aaaaaaaaaaaaaaaa']);

		// The same rules produce the same answer, so a restart under the version the page already
		// holds is served from the cache instead of asking the engine again.
		restore({ sessionId: SESSION_ID });
		startUnder('aaaaaaaaaaaaaaaa');
		await settle();

		expect(versions).toEqual(['aaaaaaaaaaaaaaaa']);

		// An edited rule set is a different answer for the same text, so the run started under it
		// goes back through the queue rather than replaying the output the old rules produced.
		restore({ sessionId: SESSION_ID });
		serving = 'bbbbbbbbbbbbbbbb';
		startUnder('bbbbbbbbbbbbbbbb');
		await settle();

		expect(versions).toEqual(['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb']);
	});
});

describe('document command generations', () => {
	it('rejects old restore/start commands after a newer cancel without overwriting new DOM', async () => {
		document.body.innerHTML = '<p>Hello world.</p>';
		const { typedRegistration, handlers, send } = createFakeContent();
		const runtime = startRuntime(typedRegistration, send, SESSION_ID);
		const base = { tabId: 7, sessionId: SESSION_ID, sourceLanguage: 'en', targetLanguage: 'es' };
		handlers.get('translation.startPage')!({ ...base, translationGeneration: 1 });
		handlers.get('translation.stopPage')!({ ...base, translationGeneration: 2 });
		handlers.get('translation.startPage')!({ ...base, translationGeneration: 3 });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(document.body.textContent).toBe('Traducido.');
		expect(() =>
			handlers.get('translation.restore')!({ ...base, translationGeneration: 1 }),
		).toThrow(expect.objectContaining({ code: 'STALE_DOCUMENT_SESSION' }));
		expect(() =>
			handlers.get('translation.startPage')!({ ...base, translationGeneration: 2 }),
		).toThrow(expect.objectContaining({ code: 'STALE_DOCUMENT_SESSION' }));
		expect(document.body.textContent).toBe('Traducido.');
		runtime.restore();
		runtime.dispose();
	});

	it('coalesces iframe changes and stops observing after cancellation', async () => {
		document.body.innerHTML = '<p>Hello world.</p>';
		const { typedRegistration, send } = createFakeContent();
		const runtime = startRuntime(typedRegistration, send, SESSION_ID);
		runtime.start('en', 'es');
		const frame = document.createElement('iframe');
		document.body.append(frame);
		frame.srcdoc = '<p>New document.</p>';
		frame.srcdoc = '<p>Replaced document.</p>';
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(
			send.mock.calls.filter(([type]) => type === 'translation.page.frames.sync'),
		).toHaveLength(1);
		runtime.cancel();
		frame.srcdoc = '<p>After cancellation.</p>';
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(
			send.mock.calls.filter(([type]) => type === 'translation.page.frames.sync'),
		).toHaveLength(1);
		runtime.start('en', 'es');
		frame.srcdoc = '<p>After explicit restart.</p>';
		await vi.waitFor(() => {
			expect(
				send.mock.calls.filter(([type]) => type === 'translation.page.frames.sync'),
			).toHaveLength(2);
		});
		runtime.restore();
		runtime.dispose();
	});
});

describe('element rules in the document runtime', () => {
	// The other cases in this file share the global jsdom document and leave
	// their runtimes observing it, so these cases own a private document.
	function createRulesHarness(
		initialRules: Array<{
			id: string;
			selector: string;
			label: string;
			enabled: boolean;
			createdAt: number;
		}>,
	) {
		const doc = createTestDocument(
			'<div id="page-root"><p>Keep.</p><div class="promo">Skip.</div></div>',
		);
		const view = doc.defaultView as unknown as Window;
		const { typedRegistration, send } = createFakeContent();
		let listener: ((rules: unknown) => void) | null = null;
		const unlink = vi.fn();
		const runtime = startRuntime(typedRegistration, send, SESSION_ID, {
			view,
			document: doc,
			MutationObserver: (view as unknown as { MutationObserver: never }).MutationObserver,
			readElementRules: async () => initialRules,
			subscribeElementRules: (next) => {
				listener = next as (rules: unknown) => void;

				return unlink;
			},
		});
		// The initial read is asynchronous; the callers start once it landed.
		const ready = new Promise((resolve) => setTimeout(resolve, 0));

		return {
			doc,
			runtime,
			send,
			unlink,
			ready,
			notify: (rules: unknown) => listener?.(rules),
		};
	}

	it('applies the stored rules of the document origin before the first scan', async () => {
		const { runtime, send, ready } = createRulesHarness([
			{ id: 'r', selector: '.promo', label: 'Promo', enabled: true, createdAt: 0 },
		]);

		await ready;
		runtime.start('en', 'es');
		await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThan(0));

		const payloads = send.mock.calls
			.filter(([type]) => type === 'translation.start')
			.map(([, payload]) => (payload as { text: string }).text);

		expect(payloads).toEqual(['Keep.']);

		runtime.dispose();
	});

	it('restores and re-translates when a storage change alters the excluded set', async () => {
		const { doc, runtime, send, notify, ready } = createRulesHarness([]);

		await ready;
		runtime.start('en', 'es');
		await vi.waitFor(() => expect(runtime.snapshot().state).toBe('translated'));

		const before = send.mock.calls.length;

		expect(before).toBeGreaterThan(0);
		expect(doc.querySelector('.promo')?.textContent).toBe('Traducido.');

		notify([{ id: 'r', selector: '.promo', label: 'Promo', enabled: true, createdAt: 0 }]);

		await vi.waitFor(() => expect(doc.querySelector('.promo')?.textContent).toBe('Skip.'));
		await vi.waitFor(() => expect(runtime.snapshot().state).toBe('translated'));

		// The unchanged paragraph is served from the output cache, so the new run
		// never asks the engine for text the old run already translated.
		const payloads = send.mock.calls
			.slice(before)
			.filter(([type]) => type === 'translation.start')
			.map(([, payload]) => (payload as { text: string }).text);

		expect(payloads).not.toContain('Skip.');
		expect(doc.querySelector('p')?.textContent).toBe('Traducido.');

		runtime.dispose();
	});

	it('unsubscribes from rule changes on dispose', () => {
		const { runtime, unlink } = createRulesHarness([]);

		runtime.dispose();

		expect(unlink).toHaveBeenCalledTimes(1);
	});
});

describe('origin-scoped element rules', () => {
	beforeEach(async () => {
		await fakeBrowser.storage.local.set({
			[ELEMENT_RULES_STORAGE_KEY]: {
				'https://top.example': [
					{ id: 'top', selector: '.top-ad', label: 'top', enabled: true, createdAt: 0 },
				],
				'https://frame.example': [
					{ id: 'frame', selector: '.frame-ad', label: 'frame', enabled: true, createdAt: 0 },
				],
			},
		});
	});

	it('gives each document only the rules of its own origin', async () => {
		expect(
			(await readOriginElementRules('https://top.example')).map((rule) => rule.selector),
		).toEqual(['.top-ad']);
		expect(
			(await readOriginElementRules('https://frame.example')).map((rule) => rule.selector),
		).toEqual(['.frame-ad']);
		expect(await readOriginElementRules('https://third.example')).toEqual([]);
	});

	it('reports storage changes only for the subscribed origin', async () => {
		const top = vi.fn();
		const frame = vi.fn();
		const unlinkTop = subscribeOriginElementRules('https://top.example', top);
		const unlinkFrame = subscribeOriginElementRules('https://frame.example', frame);

		await fakeBrowser.storage.local.set({
			[ELEMENT_RULES_STORAGE_KEY]: {
				'https://frame.example': [
					{ id: 'frame', selector: '#updated', label: 'frame', enabled: true, createdAt: 0 },
				],
			},
		});

		await vi.waitFor(() => expect(frame).toHaveBeenCalled());

		expect(frame.mock.calls.at(-1)?.[0]).toEqual([
			expect.objectContaining({ selector: '#updated' }),
		]);
		expect(top).toHaveBeenCalledWith([]);

		unlinkTop();
		unlinkFrame();
	});
});
