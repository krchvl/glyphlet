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
		overridesBuiltin: false,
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
		getKeepDictionaries: vi.fn(async () => ({ dictionaries: [], state })),
		createKeepDictionary: vi.fn(async (name: string) => ({
			dictionary: { id: 'keep-1', name, enabled: true, words: [] },
			state,
		})),
		deleteKeepDictionary: vi.fn(async () => ({ deleted: true, state })),
		toggleKeepDictionary: vi.fn(async (id: string, enabled: boolean) => ({
			dictionary: { id, name: 'Global words', enabled, words: [] },
			state,
		})),
		addKeepWord: vi.fn(async (dictionaryId: string, word: string) => ({
			dictionary: {
				id: dictionaryId,
				name: 'Global words',
				enabled: true,
				words: [{ id: 'word-1', word }],
			},
			state,
		})),
		updateKeepWord: vi.fn(async (dictionaryId: string, id: string, word: string) => ({
			dictionary: {
				id: dictionaryId,
				name: 'Global words',
				enabled: true,
				words: [{ id, word }],
			},
			state,
		})),
		deleteKeepWord: vi.fn(async (dictionaryId: string) => ({
			dictionary: { id: dictionaryId, name: 'Global words', enabled: true, words: [] },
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
