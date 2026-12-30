import { ONBOARDING_PENDING_STORAGE_KEY } from '@/shared/onboarding';

// The flag is written by the background on install rather than derived from a
// "completed" marker, so a user who updates an existing installation is not sent
// through a flow they never had the chance to answer.
export async function readOnboardingPending(): Promise<boolean> {
	const stored = await browser.storage.local.get(ONBOARDING_PENDING_STORAGE_KEY);

	return stored[ONBOARDING_PENDING_STORAGE_KEY] === true;
}

export async function clearOnboardingPending(): Promise<void> {
	await browser.storage.local.remove(ONBOARDING_PENDING_STORAGE_KEY);
}
