import { TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';

export const SOURCE_LANGUAGE_STORAGE_KEY = 'translation:sourceLanguage';

export const TARGET_LANGUAGE_STORAGE_KEY = 'translation:targetLanguage';

export const SOURCE_TEXT_STORAGE_KEY = 'translation:sourceText';

export const LAST_TEXT_RESULT_STORAGE_KEY = 'translation:lastTextResult';

export const DEFAULT_SOURCE_LANGUAGE = 'ru';

export const DEFAULT_TARGET_LANGUAGE = 'en';

export type StoredTextResult = {
	sourceLanguage: string;
	targetLanguage: string;
	sourceText: string;
	translatedText: string;
};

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

export async function readStoredSourceText(): Promise<string> {
	const stored = await browser.storage.local.get(SOURCE_TEXT_STORAGE_KEY);
	const value = stored[SOURCE_TEXT_STORAGE_KEY];

	if (typeof value !== 'string') {
		return '';
	}

	return value.length > TEXT_TRANSLATION_MAX_LENGTH
		? value.slice(0, TEXT_TRANSLATION_MAX_LENGTH)
		: value;
}

export async function readStoredLastTextResult(): Promise<StoredTextResult | null> {
	const stored = await browser.storage.local.get(LAST_TEXT_RESULT_STORAGE_KEY);
	const value = stored[LAST_TEXT_RESULT_STORAGE_KEY];

	if (typeof value !== 'object' || value === null) {
		return null;
	}

	const candidate = value as Partial<StoredTextResult>;

	if (
		typeof candidate.sourceLanguage !== 'string' ||
		typeof candidate.targetLanguage !== 'string' ||
		typeof candidate.sourceText !== 'string' ||
		typeof candidate.translatedText !== 'string' ||
		candidate.sourceText.length === 0 ||
		candidate.sourceText.length > TEXT_TRANSLATION_MAX_LENGTH ||
		candidate.translatedText.length === 0
	) {
		return null;
	}

	return {
		sourceLanguage: candidate.sourceLanguage,
		targetLanguage: candidate.targetLanguage,
		sourceText: candidate.sourceText,
		translatedText: candidate.translatedText,
	};
}

export async function saveTargetLanguage(value: string): Promise<void> {
	await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: value });
}

export async function saveSourceText(value: string): Promise<void> {
	await browser.storage.local.set({ [SOURCE_TEXT_STORAGE_KEY]: value });
}

export async function saveLastTextResult(result: StoredTextResult): Promise<void> {
	await browser.storage.local.set({ [LAST_TEXT_RESULT_STORAGE_KEY]: result });
}

export async function clearLastTextResult(): Promise<void> {
	await browser.storage.local.remove(LAST_TEXT_RESULT_STORAGE_KEY);
}

export async function clearStoredText(): Promise<void> {
	await browser.storage.local.remove([SOURCE_TEXT_STORAGE_KEY, LAST_TEXT_RESULT_STORAGE_KEY]);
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
