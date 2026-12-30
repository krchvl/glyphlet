import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

import { ONBOARDING_PENDING_STORAGE_KEY } from '@/shared/onboarding';

import { registerFirstRunOpener } from './first-run';

async function install(reason: string) {
	fakeBrowser.runtime.onInstalled.trigger({ reason } as never);
	// The listener reports through a promise it does not await: the storage write
	// has to settle before the popup call is even made.
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
}

describe('first-run opener', () => {
	beforeEach(() => {
		fakeBrowser.reset();
	});

	it('marks the first run and opens the popup on install', async () => {
		const openPopup = vi.fn(async () => undefined);
		(fakeBrowser.action as unknown as { openPopup: unknown }).openPopup = openPopup;
		const stop = registerFirstRunOpener();

		await install('install');

		expect(openPopup).toHaveBeenCalledTimes(1);
		await expect(fakeBrowser.storage.local.get(ONBOARDING_PENDING_STORAGE_KEY)).resolves.toEqual({
			[ONBOARDING_PENDING_STORAGE_KEY]: true,
		});

		stop();
	});

	it('leaves an update and a browser update alone', async () => {
		const openPopup = vi.fn(async () => undefined);
		(fakeBrowser.action as unknown as { openPopup: unknown }).openPopup = openPopup;
		const stop = registerFirstRunOpener();

		await install('update');
		await install('browser_update');

		expect(openPopup).not.toHaveBeenCalled();
		await expect(fakeBrowser.storage.local.get(ONBOARDING_PENDING_STORAGE_KEY)).resolves.toEqual(
			{},
		);

		stop();
	});

	it('keeps the first run pending when the browser refuses to open the popup', async () => {
		(fakeBrowser.action as unknown as { openPopup: unknown }).openPopup = vi.fn(async () => {
			throw new Error('no window is focused');
		});
		const stop = registerFirstRunOpener();

		await install('install');

		// The popup is only a shortcut: the flag is what makes the flow appear the
		// next time the user opens it.
		await expect(fakeBrowser.storage.local.get(ONBOARDING_PENDING_STORAGE_KEY)).resolves.toEqual({
			[ONBOARDING_PENDING_STORAGE_KEY]: true,
		});

		stop();
	});

	it('stops listening once the service generation is destroyed', async () => {
		const openPopup = vi.fn(async () => undefined);
		(fakeBrowser.action as unknown as { openPopup: unknown }).openPopup = openPopup;
		const stop = registerFirstRunOpener();

		stop();
		await install('install');

		expect(openPopup).not.toHaveBeenCalled();
	});
});
