export const SOURCE_LANGUAGE_STORAGE_KEY = 'translation:sourceLanguage';

export const TARGET_LANGUAGE_STORAGE_KEY = 'translation:targetLanguage';

export const DEFAULT_SOURCE_LANGUAGE = 'ru';

export const DEFAULT_TARGET_LANGUAGE = 'en';

export async function readStoredSourceLanguage(): Promise<string> {
	const stored = await browser.storage.local.get(SOURCE_LANGUAGE_STORAGE_KEY);
	const value = stored[SOURCE_LANGUAGE_STORAGE_KEY];

	return typeof value === 'string' && value.length > 0 ? value : DEFAULT_SOURCE_LANGUAGE;
}

export async function readStoredTargetLanguage(): Promise<string> {
	const stored = await browser.storage.local.get(TARGET_LANGUAGE_STORAGE_KEY);
	const value = stored[TARGET_LANGUAGE_STORAGE_KEY];

	return typeof value === 'string' && value.length > 0 ? value : DEFAULT_TARGET_LANGUAGE;
}

export async function saveTargetLanguage(value: string): Promise<void> {
	await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: value });
}

export async function saveLanguagePair(
	sourceLanguage: string,
	targetLanguage: string,
): Promise<void> {
	await browser.storage.local.set({
		[SOURCE_LANGUAGE_STORAGE_KEY]: sourceLanguage,
		[TARGET_LANGUAGE_STORAGE_KEY]: targetLanguage,
	});
}
