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
});
