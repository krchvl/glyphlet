// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { createPageTranslationRuntime } from './content-wiring';

const SESSION_ID = 'session-1';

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

		createPageTranslationRuntime(typedRegistration, vi.fn(), SESSION_ID);

		expect(handlers.has('translation.restore')).toBe(true);
		expect(handlers.has('translation.resolveSource')).toBe(true);
		expect(handlers.has('translation.startPage')).toBe(true);
		expect(handlers.has('translation.stateQuery')).toBe(true);
		expect(handlers.has('translation.stopPage')).toBe(true);
		expect(typedRegistration.registerHandler).toHaveBeenCalledTimes(5);
	});

	it('maps a full restoration to restored:true', () => {
		const { typedRegistration, handlers } = createFakeContent();

		createPageTranslationRuntime(typedRegistration, vi.fn(), SESSION_ID);

		const handler = handlers.get('translation.restore')!;

		expect(handler({ sessionId: SESSION_ID })).toEqual({ restored: true });
	});

	it('rejects a request from a different document session', () => {
		const { typedRegistration, handlers } = createFakeContent();

		createPageTranslationRuntime(typedRegistration, vi.fn(), SESSION_ID);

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
		const runtime = createPageTranslationRuntime(typedRegistration, send, SESSION_ID);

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

		createPageTranslationRuntime(typedRegistration, send as never, SESSION_ID);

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
		const runtime = createPageTranslationRuntime(typedRegistration, send, SESSION_ID);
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
		const runtime = createPageTranslationRuntime(typedRegistration, send, SESSION_ID);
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
