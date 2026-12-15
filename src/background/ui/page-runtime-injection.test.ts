import { describe, expect, it, vi } from 'vitest';

import { createPageRuntimeInjector } from './page-runtime-injection';

describe('createPageRuntimeInjector', () => {
	it('sets the bootstrap mode before injecting the shared script set', async () => {
		const order: string[] = [];
		const executeScript = vi.fn(async () => {
			order.push('mode');
		});
		const injectContentScripts = vi.fn(async () => {
			order.push('scripts');
		});
		const inject = createPageRuntimeInjector({ executeScript, injectContentScripts });

		await inject(7, 'manual');

		expect(executeScript).toHaveBeenCalledWith(
			expect.objectContaining({
				target: { tabId: 7 },
				world: 'ISOLATED',
				args: ['manual'],
			}),
		);
		expect(injectContentScripts).toHaveBeenCalledWith(7);
		expect(order).toEqual(['mode', 'scripts']);
	});

	it('also sets the automatic mode explicitly', async () => {
		const executeScript = vi.fn(async () => undefined);
		const injectContentScripts = vi.fn(async () => undefined);
		const inject = createPageRuntimeInjector({ executeScript, injectContentScripts });

		await inject(7, 'automatic');

		expect(executeScript).toHaveBeenCalledWith(expect.objectContaining({ args: ['automatic'] }));
		expect(injectContentScripts).toHaveBeenCalledWith(7);
	});
});
