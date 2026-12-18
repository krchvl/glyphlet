import { NO_DICTIONARY_RULES_FINGERPRINT, TEXT_TRANSLATION_MAX_LENGTH } from '@/shared/messaging';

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
	// Which terminology rules produced the stored answer; a record written before the overlay existed
	// carries no version and reads as the no-rules one.
	dictionaryFingerprint: string;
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
		dictionaryFingerprint:
			typeof candidate.dictionaryFingerprint === 'string' &&
			candidate.dictionaryFingerprint.length > 0
				? candidate.dictionaryFingerprint
				: NO_DICTIONARY_RULES_FINGERPRINT,
	};
}

export async function saveTargetLanguage(value: string): Promise<void> {
	await browser.storage.local.set({ [TARGET_LANGUAGE_STORAGE_KEY]: value });
}

// Typed-text persistence runs as write-queue entries guarded by an epoch: a
// Clear (or a result-invalidating edit) bumps the epoch, so a write that was
// already issued before the clear is skipped when the queue reaches it, and a
// write that started running still loses to the queued remove.
let textPersistenceEpoch = 0;
let textWriteChain: Promise<unknown> = Promise.resolve();

function queueTextWrite<T>(operation: () => Promise<T>): Promise<T> {
	const run = textWriteChain.then(operation, operation);
	textWriteChain = run.then(
		() => undefined,
		() => undefined,
	);

	return run;
}

export function currentTextPersistenceEpoch(): number {
	return textPersistenceEpoch;
}

export function invalidateLastTextResult(): number {
	textPersistenceEpoch += 1;

	return textPersistenceEpoch;
}

export async function saveSourceText(value: string, epoch = textPersistenceEpoch): Promise<void> {
	const captured = epoch;

	await queueTextWrite(async () => {
		if (captured !== textPersistenceEpoch) {
			return;
		}

		await browser.storage.local.set({ [SOURCE_TEXT_STORAGE_KEY]: value });
	});
}

export async function saveLastTextResult(
	result: StoredTextResult,
	epoch = textPersistenceEpoch,
): Promise<void> {
	const captured = epoch;

	await queueTextWrite(async () => {
		if (captured !== textPersistenceEpoch) {
			return;
		}

		await browser.storage.local.set({ [LAST_TEXT_RESULT_STORAGE_KEY]: result });
	});
}

export async function clearLastTextResult(epoch = textPersistenceEpoch): Promise<void> {
	await queueTextWrite(() =>
		epoch === textPersistenceEpoch
			? browser.storage.local.remove(LAST_TEXT_RESULT_STORAGE_KEY)
			: Promise.resolve(),
	);
}

export async function clearStoredText(): Promise<void> {
	textPersistenceEpoch += 1;

	await queueTextWrite(() =>
		browser.storage.local.remove([SOURCE_TEXT_STORAGE_KEY, LAST_TEXT_RESULT_STORAGE_KEY]),
	);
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
