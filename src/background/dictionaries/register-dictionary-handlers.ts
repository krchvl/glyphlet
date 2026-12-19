import { createProtocolError, isProtocolError } from '@/shared/messaging/protocol';
import { isStorageError } from '@/background/storage/storage-errors';
import type { ProtocolError } from '@/shared/messaging/protocol';
import type {
	DictionaryBuiltinSetEntry,
	DictionaryRuleDeletePayload,
	DictionaryRuleDeleteResult,
	DictionaryRuleEntry,
	DictionaryRuleListPayload,
	DictionaryRuleListResult,
	DictionaryRuleSavePayload,
	DictionaryRuleSaveResult,
	DictionarySetTogglePayload,
	DictionarySetToggleResult,
	KeepDictionaryEntry,
	KeepDictionaryListResult,
	KeepDictionaryCreateResult,
	KeepDictionaryDeleteResult,
	KeepDictionaryToggleResult,
	KeepWordAddResult,
	KeepWordUpdateResult,
	KeepWordDeleteResult,
} from '@/shared/messaging';
import type { LanguagePair } from '@/overlay/selector';
import type { OverlayRule } from '@/overlay/types';
import type { MessageRouter } from '@/background/message-router';
import type { DictionaryRuleView } from './dictionary-manager';
import type { DictionaryService } from './dictionary-service';

// The state answer is what lets a page cache and the popup invalidate on a rule edit, so it is
// registered before the editing surface exists (dictionaries.md §11).
//
// `resolveLanguage` has to be the rule the translation path resolves request tags with: a row stored
// under any other name is a row no request ever looks up.
export function createDictionaryHandlerRegistration(
	service: DictionaryService,
	resolveLanguage: (tag: string) => string,
): (router: MessageRouter) => void {
	const { manager } = service;

	function pairOf(payload: { sourceLanguage: string; targetLanguage: string }): LanguagePair {
		const pair = {
			sourceLanguage: resolveLanguage(payload.sourceLanguage),
			targetLanguage: resolveLanguage(payload.targetLanguage),
		};

		// Two locales the catalog treats as one language cannot hold a rule between them.
		if (pair.sourceLanguage === pair.targetLanguage) {
			throw invalidPayload('A rule needs two different languages.');
		}

		return pair;
	}

	// Rows are addressed by id, and only the manager knows which listed rule that id belongs to, so
	// an edit looks the row up instead of trusting the interface to have kept it.
	async function findView(pair: LanguagePair, id: string): Promise<DictionaryRuleView | null> {
		const { rules } = await manager.listRules(pair);

		return rules.find((view) => view.rule.id === id) ?? null;
	}

	async function listRules(payload: DictionaryRuleListPayload): Promise<DictionaryRuleListResult> {
		const pair = pairOf(payload);
		const listed = await manager.listRules(pair);

		return {
			sets: listed.sets.map(toSetEntry),
			words: listed.words.map((word) => ({
				setId: word.setId,
				source: word.source,
				target: word.target,
				overriddenBy: word.overriddenBy === null ? null : toEntry(word.overriddenBy, true),
			})),
			rules: listed.rules.map((view) => toEntry(view.rule, view.overriddenBuiltin !== null)),
			diagnostics: [...listed.diagnostics],
			state: await service.state(),
		};
	}

	async function saveRule(payload: DictionaryRuleSavePayload): Promise<DictionaryRuleSaveResult> {
		const pair = pairOf(payload);
		const previous = payload.id === undefined ? null : await findView(pair, payload.id);

		if (payload.id !== undefined && previous === null) {
			// A shipped phrase is listed nowhere the interface can name, so the id it carries is
			// refused with the reason that is true for it rather than as a missing row.
			if (manager.ownsBuiltinRule(payload.id)) {
				throw builtinIsReadOnly();
			}

			throw createProtocolError(
				'RESOURCE_UNAVAILABLE',
				'No saved phrase matches this entry any more.',
				{ retryable: false },
			);
		}

		const changes = {
			source: payload.source,
			target: payload.target,
			enabled: payload.enabled ?? true,
		};

		const rule = await runEditing(() =>
			previous === null
				? manager.addRule({ ...pair, ...changes })
				: manager.editRule(previous.rule, changes),
		);

		return { rule: toEntry(rule, manager.isOverridingBuiltin(rule)), state: await service.state() };
	}

	async function deleteRule(
		payload: DictionaryRuleDeletePayload,
	): Promise<DictionaryRuleDeleteResult> {
		const pair = pairOf(payload);
		const existing = await findView(pair, payload.id);

		// A row that is already gone is the outcome the caller wanted, not a failure: two windows can
		// both offer the same delete.
		if (existing === null) {
			if (manager.ownsBuiltinRule(payload.id)) {
				throw builtinIsReadOnly();
			}

			return { deleted: false, state: await service.state() };
		}

		const deleted = await runEditing(() => manager.removeRule(existing.rule));

		return { deleted, state: await service.state() };
	}

	// Switching a set is the only write a built-in dictionary ever has: the phrases inside it stay
	// shipped wording, and switching it back drops the row that stored the choice.
	async function toggleSet(
		payload: DictionarySetTogglePayload,
	): Promise<DictionarySetToggleResult> {
		const sets = await runEditing(
			() => manager.setSetEnabled(payload),
			'The dictionary could not be changed.',
		);

		return { sets: sets.map(toSetEntry), state: await service.state() };
	}

	async function listKeepDictionaries(): Promise<KeepDictionaryListResult> {
		const dictionaries = await manager.listKeepDictionaries();
		return { dictionaries: dictionaries.map(toKeepEntry), state: await service.state() };
	}

	async function createKeepDictionary(name: string): Promise<KeepDictionaryCreateResult> {
		const dictionary = await runEditing(() => manager.createKeepDictionary(name));
		return { dictionary: toKeepEntry(dictionary), state: await service.state() };
	}

	async function deleteKeepDictionary(id: string): Promise<KeepDictionaryDeleteResult> {
		const deleted = await runEditing(() => manager.deleteKeepDictionary(id));
		return { deleted, state: await service.state() };
	}

	async function toggleKeepDictionary(
		id: string,
		enabled: boolean,
	): Promise<KeepDictionaryToggleResult> {
		const dictionary = await runEditing(() => manager.setKeepDictionaryEnabled(id, enabled));
		return { dictionary: toKeepEntry(dictionary), state: await service.state() };
	}

	async function addKeepWord(dictionaryId: string, word: string): Promise<KeepWordAddResult> {
		const dictionary = await runEditing(() => manager.addKeepWord(dictionaryId, word));
		return { dictionary: toKeepEntry(dictionary), state: await service.state() };
	}

	async function updateKeepWord(
		dictionaryId: string,
		id: string,
		word: string,
	): Promise<KeepWordUpdateResult> {
		const dictionary = await runEditing(() => manager.updateKeepWord(dictionaryId, id, word));
		return { dictionary: toKeepEntry(dictionary), state: await service.state() };
	}

	async function deleteKeepWord(dictionaryId: string, id: string): Promise<KeepWordDeleteResult> {
		const dictionary = await runEditing(() => manager.deleteKeepWord(dictionaryId, id));
		return { dictionary: toKeepEntry(dictionary), state: await service.state() };
	}

	return (router: MessageRouter): void => {
		router.registerHandler('dictionary.state', () => service.state());
		router.registerHandler('dictionary.rule.list', (payload) => listRules(payload));
		router.registerHandler('dictionary.rule.save', (payload) => saveRule(payload));
		router.registerHandler('dictionary.rule.delete', (payload) => deleteRule(payload));
		router.registerHandler('dictionary.set.toggle', (payload) => toggleSet(payload));
		router.registerHandler('dictionary.keep.list', () => listKeepDictionaries());
		router.registerHandler('dictionary.keep.create', (payload) =>
			createKeepDictionary(payload.name),
		);
		router.registerHandler('dictionary.keep.delete', (payload) => deleteKeepDictionary(payload.id));
		router.registerHandler('dictionary.keep.toggle', (payload) =>
			toggleKeepDictionary(payload.id, payload.enabled),
		);
		router.registerHandler('dictionary.keep.word.add', (payload) =>
			addKeepWord(payload.dictionaryId, payload.word),
		);
		router.registerHandler('dictionary.keep.word.update', (payload) =>
			updateKeepWord(payload.dictionaryId, payload.id, payload.word),
		);
		router.registerHandler('dictionary.keep.word.delete', (payload) =>
			deleteKeepWord(payload.dictionaryId, payload.id),
		);
	};
}

function toSetEntry(set: DictionaryBuiltinSetEntry): DictionaryBuiltinSetEntry {
	return { ...set };
}

function toEntry(rule: OverlayRule, overridesBuiltin: boolean): DictionaryRuleEntry {
	return {
		id: rule.id,
		sourceLanguage: rule.sourceLanguage,
		targetLanguage: rule.targetLanguage,
		source: rule.source,
		target: rule.target,
		enabled: rule.enabled,
		overridesBuiltin,
	};
}

function toKeepEntry(
	dictionary: import('./dictionary-manager').KeepDictionaryView,
): KeepDictionaryEntry {
	return {
		id: dictionary.id,
		name: dictionary.name,
		enabled: dictionary.enabled,
		words: dictionary.words.map((word) => ({ ...word })),
	};
}

// A dictionary layer failure reaches the interface as words it can show, and never as a translation
// that stopped working: only the editing requests can report one.
async function runEditing<T>(
	operation: () => Promise<T>,
	fallback = 'The phrase could not be saved.',
): Promise<T> {
	try {
		return await operation();
	} catch (error) {
		throw asProtocolError(error, fallback);
	}
}

function asProtocolError(error: unknown, fallback: string): ProtocolError {
	// Checked first because a storage error also looks like a protocol error to a shape test, and its
	// code is a storage reason no caller has words for.
	if (isStorageError(error)) {
		const unavailable = error.code === 'quota-exceeded' || error.code === 'storage-unavailable';

		return createProtocolError(
			unavailable ? 'RESOURCE_UNAVAILABLE' : 'INVALID_PAYLOAD',
			error.message,
			{ retryable: error.code === 'storage-unavailable' },
		);
	}

	if (isProtocolError(error)) {
		return error;
	}

	return createProtocolError('INTERNAL_ERROR', fallback, { retryable: false });
}

function invalidPayload(message: string): ProtocolError {
	return createProtocolError('INVALID_PAYLOAD', message, { retryable: false });
}

// Saving over a shipped phrase is allowed as a copy, which is what makes deleting the copy restore
// the shipped wording (dictionaries.md §4).
function builtinIsReadOnly(): ProtocolError {
	return invalidPayload('A built-in phrase cannot be changed. Save it as your own phrase instead.');
}
