import { ONBOARDING_PENDING_STORAGE_KEY } from '@/shared/onboarding';

const INSTALL_REASON = 'install';

// The popup is the only surface that hosts the first-run flow, and a browser may
// refuse to open it: Chrome and Firefox reject the call when no window is
// focused, and an installation can also happen while the browser is shutting
// down. The flag is therefore what makes the flow appear; opening the popup is
// only a shortcut to it.
async function startFirstRun(): Promise<void> {
	// Written first: the popup decides from the flag, so it must already be there
	// when the popup reads it.
	try {
		await browser.storage.local.set({ [ONBOARDING_PENDING_STORAGE_KEY]: true });
	} catch {
		// Without storage the flow cannot be offered at all, and there is nothing
		// left to open it for.
		return;
	}

	await browser.action.openPopup().catch(() => undefined);
}

export function registerFirstRunOpener(): () => void {
	const listener = (details: { reason: string }): void => {
		if (details.reason === INSTALL_REASON) {
			void startFirstRun();
		}
	};

	browser.runtime.onInstalled.addListener(listener);

	return () => {
		browser.runtime.onInstalled.removeListener(listener);
	};
}
