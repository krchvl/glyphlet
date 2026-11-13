// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { createPageTranslationRuntime } from './content-wiring';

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

		createPageTranslationRuntime(typedRegistration, vi.fn());

		expect(handlers.has('translation.restore')).toBe(true);
		expect(handlers.has('translation.resolveSource')).toBe(true);
		expect(handlers.has('translation.startPage')).toBe(true);
		expect(handlers.has('translation.stateQuery')).toBe(true);
		expect(handlers.has('translation.stopPage')).toBe(true);
		expect(typedRegistration.registerHandler).toHaveBeenCalledTimes(5);
	});

	it('maps a full restoration to restored:true', () => {
		const { typedRegistration, handlers } = createFakeContent();

		const controller = createPageTranslationRuntime(typedRegistration, vi.fn());
		void controller;

		const handler = handlers.get('translation.restore')!;

		// Nothing was translated: restoring is trivially complete.
		expect(handler({ tabId: 1 })).toEqual({ restored: true });
	});

	it('answers restored:false for partially conflicted restoration reports', () => {
		const { typedRegistration, handlers } = createFakeContent();
		const controller = createPageTranslationRuntime(typedRegistration, vi.fn());

		const handler = handlers.get('translation.restore')!;
		const restoreSpy = vi.spyOn(controller, 'restore');
		restoreSpy.mockReturnValue({
			status: 'conflicted',
			segments: [],
			unrestorableSegmentIds: ['seg-1'],
		});

		expect(handler({ tabId: 1 })).toEqual({ restored: false });
		expect(restoreSpy).toHaveBeenCalledWith();
	});

	it('wires the requestId through to translation.start sends', () => {
		document.body.innerHTML = '<p id="wired">Hello world.</p>';
		const { send, typedRegistration, sends } = createFakeContent();
		const controller = createPageTranslationRuntime(typedRegistration, send);

		controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const startSend = sends.find((entry) => entry.type === 'translation.start');

		expect(startSend).toBeDefined();
		expect(startSend!.options?.requestId).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('disposes on a real unload but survives back-forward cache suspension', () => {
		const { typedRegistration } = createFakeContent();
		const controller = createPageTranslationRuntime(typedRegistration, vi.fn());

		const disposeSpy = vi.spyOn(controller, 'dispose');

		window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
		expect(disposeSpy).not.toHaveBeenCalled();

		window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));
		expect(disposeSpy).toHaveBeenCalledTimes(1);
	});
});
