// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { installPageLifecycle } from './page-lifecycle';

afterEach(() => {
	document.body.innerHTML = '';
});

describe('installPageLifecycle', () => {
	it('re-registers the document session after a BFCache restore', async () => {
		const sendHello = vi.fn(async () => undefined);
		const dispose = vi.fn();
		const suspend = vi.fn();
		const remove = installPageLifecycle({ view: window, sendHello, dispose, suspend });

		window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
		expect(suspend).toHaveBeenCalledTimes(1);
		expect(dispose).not.toHaveBeenCalled();

		window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));

		await vi.waitFor(() => {
			expect(sendHello).toHaveBeenCalledTimes(1);
		});
		expect(dispose).not.toHaveBeenCalled();

		remove();
	});

	it('disposes on a real unload and removes its listeners', () => {
		const sendHello = vi.fn(async () => undefined);
		const dispose = vi.fn();
		const remove = installPageLifecycle({ view: window, sendHello, dispose });

		window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));

		expect(dispose).toHaveBeenCalledTimes(1);

		remove();

		window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }));

		expect(dispose).toHaveBeenCalledTimes(1);
	});
});
