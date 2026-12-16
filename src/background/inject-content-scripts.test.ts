import { describe, expect, it, vi } from 'vitest';

import { createContentScriptInjector, supportsDocumentAddressing } from './inject-content-scripts';
import type { ScriptingExecuteScript } from './inject-content-scripts';

type ExecuteCall = Parameters<ScriptingExecuteScript>[0];

function createExecuteRecorder(): { executeScript: ScriptingExecuteScript; calls: ExecuteCall[] } {
	const calls: ExecuteCall[] = [];

	return {
		calls,
		executeScript: async (details) => {
			calls.push(details);
			return [];
		},
	};
}

describe('createContentScriptInjector', () => {
	it('injects the SPA hook into the main world before the isolated runtime', async () => {
		const recorder = createExecuteRecorder();
		const inject = createContentScriptInjector({ executeScript: recorder.executeScript });

		await inject(7);

		expect(recorder.calls).toEqual([
			{ target: { tabId: 7 }, files: ['/spa-hook.js'], world: 'MAIN' },
			{ target: { tabId: 7 }, files: ['/content-runtime.js'], world: 'ISOLATED' },
		]);
	});

	it('skips the main-world hook on Firefox before 128', async () => {
		const recorder = createExecuteRecorder();
		const inject = createContentScriptInjector({
			executeScript: recorder.executeScript,
			getBrowserInfo: async () => ({ name: 'Firefox', version: '127.0' }),
		});

		await inject(7);

		expect(recorder.calls).toEqual([
			{ target: { tabId: 7 }, files: ['/content-runtime.js'], world: 'ISOLATED' },
		]);
	});

	it('injects the hook on Firefox 128 and newer', async () => {
		const recorder = createExecuteRecorder();
		const inject = createContentScriptInjector({
			executeScript: recorder.executeScript,
			getBrowserInfo: async () => ({ name: 'Firefox', version: '128.0' }),
		});

		await inject(7);

		expect(recorder.calls).toHaveLength(2);
		expect(recorder.calls[0]!.world).toBe('MAIN');
	});

	it('treats an unavailable browser-info probe as Chrome', async () => {
		const recorder = createExecuteRecorder();
		const inject = createContentScriptInjector({
			executeScript: recorder.executeScript,
			getBrowserInfo: async () => undefined,
		});

		await inject(7);

		expect(recorder.calls[0]!.world).toBe('MAIN');
	});

	it('propagates injection failures to the caller', async () => {
		const executeScript = vi.fn(async () => {
			throw new Error('Cannot access the page.');
		});
		const inject = createContentScriptInjector({ executeScript });

		await expect(inject(7)).rejects.toThrow('Cannot access the page.');
	});
});

describe('document targeting', () => {
	it('targets the captured Chromium document rather than a reused frameId', async () => {
		const recorder = createExecuteRecorder();
		await createContentScriptInjector({ executeScript: recorder.executeScript })(7, {
			frameId: 2,
			documentId: 'document-1',
		});
		expect(recorder.calls.map((call) => call.target)).toEqual([
			{ tabId: 7, documentIds: ['document-1'] },
			{ tabId: 7, documentIds: ['document-1'] },
		]);
	});

	it('uses a single frame target when document addressing is unavailable', async () => {
		const recorder = createExecuteRecorder();
		await createContentScriptInjector({ executeScript: recorder.executeScript })(7, { frameId: 2 });
		expect(recorder.calls.map((call) => call.target)).toEqual([
			{ tabId: 7, frameIds: [2] },
			{ tabId: 7, frameIds: [2] },
		]);
	});
});

describe('document targeting compatibility', () => {
	it.each([
		[142, false],
		[152, false],
		[153, true],
		[159, true],
	])('selects Firefox %s document addressing as %s', async (version, expected) => {
		expect(
			await supportsDocumentAddressing(async () => ({ name: 'Firefox', version: String(version) })),
		).toBe(expected);
	});
});
