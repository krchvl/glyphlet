export const TARGET_LANGUAGE_STORAGE_KEY = 'translation:targetLanguage';

export const DEFAULT_TARGET_LANGUAGE = 'en';

export async function readStoredTargetLanguage(): Promise<string> {
	const stored = await browser.storage.local.get(TARGET_LANGUAGE_STORAGE_KEY);
	const value = stored[TARGET_LANGUAGE_STORAGE_KEY];

	return typeof value === 'string' && value.length > 0 ? value : DEFAULT_TARGET_LANGUAGE;
}

export async function saveTargetLanguage(value: string): Promise<void> {
	await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: value });
}
