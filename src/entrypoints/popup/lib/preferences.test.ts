// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	clearStoredText,
	currentTextPersistenceEpoch,
	readStoredLastTextResult,
	readStoredSourceText,
	saveLastTextResult,
	saveSourceText,
} from './preferences';

describe('typed-text persistence', () => {
	beforeEach(async () => {
		await browser.storage.local.clear();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('skips an already-issued save when a clear happened before the write runs', async () => {
		let releaseSet: () => void = () => {};
		const setGate = new Promise<void>((resolve) => {
			releaseSet = resolve;
		});
		const baseSet = browser.storage.local.set.bind(browser.storage.local);
		let gateArmed = true;

		vi.spyOn(browser.storage.local, 'set').mockImplementation(async (items) => {
			if (gateArmed) {
				gateArmed = false;
				await setGate;
			}

			return baseSet(items as never);
		});

		const pendingSave = saveSourceText('Typing…');

		const clear = clearStoredText();
		releaseSet();

		await Promise.all([pendingSave, clear]);

		await expect(readStoredSourceText()).resolves.toBe('');
	});

	it('keeps a save issued after the clear', async () => {
		const epochBefore = currentTextPersistenceEpoch();

		await clearStoredText();
		await saveSourceText('kept');

		expect(currentTextPersistenceEpoch()).toBeGreaterThan(epochBefore);
		await expect(readStoredSourceText()).resolves.toBe('kept');
	});

	it('does not persist a result that belongs to a request started before the clear', async () => {
		const requestEpoch = currentTextPersistenceEpoch();

		await saveSourceText('Hello.');
		await clearStoredText();

		await saveLastTextResult(
			{
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sourceText: 'Hello.',
				translatedText: 'Hola.',
				dictionaryFingerprint: 'none',
			},
			requestEpoch,
		);

		await expect(readStoredLastTextResult()).resolves.toBeNull();
		await expect(readStoredSourceText()).resolves.toBe('');
	});
});
