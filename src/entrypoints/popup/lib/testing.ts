import { NO_DICTIONARY_RULES_FINGERPRINT } from '@/shared/messaging';
import { vi } from 'vitest';
import type {
	DictionaryBuiltinSetEntry,
	DictionaryBuiltinWord,
	DictionaryRuleDeleteResult,
	DictionaryRuleEntry,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetToggleResult,
	DictionaryStateResult,
	UserDictionaryEntry,
} from '@/shared/messaging';

// Popup tests fake the backend, and a reuse of a stored answer now asks which dictionary version the
// background runs. The default is the no-rules state, which is what an answer written without an
// overlay is keyed by.
export function dictionaryState(
	overrides: Partial<DictionaryStateResult> = {},
): DictionaryStateResult {
	return {
		fingerprint: NO_DICTIONARY_RULES_FINGERPRINT,
		builtinDigest: NO_DICTIONARY_RULES_FINGERPRINT,
		revision: 0,
		ruleCount: 0,
		pairCount: 0,
		mapperId: 'sentence-spans',
		canMapPartial: false,
		...overrides,
	};
}

export function dictionaryBuiltinSetEntry(
	overrides: Partial<DictionaryBuiltinSetEntry> = {},
): DictionaryBuiltinSetEntry {
	return {
		id: 'glyphlet.en-ru.ui-phrases',
		name: 'Glyphlet Surfing',
		version: '1',
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		entryCount: 41,
		enabled: true,
		...overrides,
	};
}

export function dictionaryRuleEntry(
	overrides: Partial<DictionaryRuleEntry> = {},
): DictionaryRuleEntry {
	return {
		id: 'rule-1',
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		source: 'Skip',
		target: 'Пропустить',
		enabled: true,
		suppressed: false,
		dictionaryId: null,
		overridesBuiltin: false,
		...overrides,
	};
}

export function userDictionaryEntry(
	overrides: Partial<UserDictionaryEntry> = {},
): UserDictionaryEntry {
	return {
		id: 'dict-1',
		name: 'Product names',
		enabled: true,
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		words: [],
		...overrides,
	};
}

// A backend for the screens a test is not about: the editing requests answer without throwing, and a
// test that exercises one overrides the stub it needs. The shipped list is empty by default because a
// dictionary row is only interesting to the screen that shows it.
export function createDictionaryRuleBackendStub(
	options: { sets?: DictionaryBuiltinSetEntry[]; words?: DictionaryBuiltinWord[] } = {},
) {
	const state = dictionaryState();
	const sets = options.sets ?? [];
	const list: DictionaryRuleListResult = {
		sets,
		words: options.words ?? [],
		rules: [],
		diagnostics: [],
		state,
	};

	return {
		getDictionaryRules: vi.fn(async (): Promise<DictionaryRuleListResult> => list),
		saveDictionaryRule: vi.fn(
			async (rule: DictionaryRuleSavePayload): Promise<DictionaryRuleSaveResult> => ({
				rule: dictionaryRuleEntry({
					id: rule.id ?? 'rule-1',
					sourceLanguage: rule.sourceLanguage,
					targetLanguage: rule.targetLanguage,
					source: rule.source,
					target: rule.target,
					enabled: rule.enabled ?? true,
				}),
				state,
			}),
		),
		deleteDictionaryRule: vi.fn(async (): Promise<DictionaryRuleDeleteResult> => ({
			deleted: true,
			state,
		})),
		getUserDictionaries: vi.fn(async () => ({ dictionaries: [], state })),
		createUserDictionary: vi.fn(
			async (name: string, sourceLanguage: string, targetLanguage: string) => ({
				dictionary: userDictionaryEntry({ name, sourceLanguage, targetLanguage }),
				state,
			}),
		),
		deleteUserDictionary: vi.fn(async () => ({ deleted: true, state })),
		toggleUserDictionary: vi.fn(async (id: string, enabled: boolean) => ({
			dictionary: userDictionaryEntry({ id, enabled }),
			state,
		})),
		addUserDictionaryWord: vi.fn(async (dictionaryId: string, source: string, target: string) => ({
			dictionary: userDictionaryEntry({
				id: dictionaryId,
				words: [{ id: 'word-1', source, target, enabled: true }],
			}),
			state,
		})),
		updateUserDictionaryWord: vi.fn(
			async (dictionaryId: string, id: string, source: string, target: string) => ({
				dictionary: userDictionaryEntry({
					id: dictionaryId,
					words: [{ id, source, target, enabled: true }],
				}),
				state,
			}),
		),
		deleteUserDictionaryWord: vi.fn(async (dictionaryId: string) => ({
			dictionary: userDictionaryEntry({ id: dictionaryId }),
			state,
		})),
		toggleDictionarySet: vi.fn(
			async (setId: string, enabled: boolean): Promise<DictionarySetToggleResult> => ({
				sets: sets.map((set) => (set.id === setId ? { ...set, enabled } : set)),
				state,
			}),
		),
	};
}
