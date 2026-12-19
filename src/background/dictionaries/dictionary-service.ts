import { pairKey } from '@/overlay/selector';
import { SENTENCE_SPANS_MAPPER } from '@/overlay/mappers/sentence-spans';
import { openDictionaryDatabase } from './dictionary-database';
import { createDictionaryManager } from './dictionary-manager';
import { createDictionaryRepository } from './dictionary-repository';
import { createStorageError } from '@/background/storage/storage-errors';
import type { SpanMapper } from '@/overlay/mapping';
import type { OverlayRule } from '@/overlay/types';
import type { DictionaryStateResult } from '@/shared/messaging';
import type { DictionaryRepository } from './dictionary-repository';
import type { DictionaryManager } from './dictionary-manager';
import type { OverlayProvider } from '@/background/translation/overlay-provider';

export type DictionaryServiceOptions = {
	// Injected so a test can hand the service an already open connection; production leaves it out
	// and the service connects on the first request the overlay is actually used for.
	openDatabase?: () => Promise<IDBDatabase>;
	repository?: DictionaryRepository;
	mapper?: SpanMapper;
	builtinValues?: readonly unknown[];
};

export type DictionaryService = {
	// The translation path takes its rules and its mechanism from here, and never learns that a
	// store sits behind it.
	overlay: OverlayProvider;
	state: () => Promise<DictionaryStateResult>;
	manager: DictionaryManager;
	close: () => void;
};

// The connection is opened on demand rather than during startup: an extension that never uses a
// rule should not pay for a database, and a database that cannot be opened must not delay the
// services the background needs to translate.
export function createDictionaryService(options: DictionaryServiceOptions = {}): DictionaryService {
	const mapper = options.mapper ?? SENTENCE_SPANS_MAPPER;
	const open = options.openDatabase ?? openDictionaryDatabase;

	let database: IDBDatabase | null = null;
	let opening: Promise<DictionaryRepository> | null = null;
	let closed = false;

	function repository(): Promise<DictionaryRepository> {
		if (closed) {
			return Promise.reject(
				createStorageError('storage-unavailable', 'The dictionary service is closed.'),
			);
		}

		if (opening === null) {
			opening = open()
				.then((db) => {
					if (closed) {
						db.close();

						throw createStorageError('storage-unavailable', 'The dictionary service is closed.');
					}

					database = db;

					return createDictionaryRepository(db);
				})
				.catch((error: unknown) => {
					// A failed connection stays retryable: a rejected promise kept here would disable
					// the overlay until the runtime restarts.
					opening = null;

					throw error;
				});
		}

		return opening;
	}

	const lazyRepository: DictionaryRepository = options.repository ?? {
		listRules: async (pair) => (await repository()).listRules(pair),
		getRule: async (pair, normalizedSource) => (await repository()).getRule(pair, normalizedSource),
		getRuleById: async (id) => (await repository()).getRuleById(id),
		readMeta: async () => (await repository()).readMeta(),
		listSetStates: async () => (await repository()).listSetStates(),
		listUserDictionaries: async () => (await repository()).listUserDictionaries(),
		createUserDictionary: async (input) => (await repository()).createUserDictionary(input),
		deleteUserDictionary: async (id) => (await repository()).deleteUserDictionary(id),
		setUserDictionaryEnabled: async (id, enabled) =>
			(await repository()).setUserDictionaryEnabled(id, enabled),
		setSetEnabled: async (input) => (await repository()).setSetEnabled(input),
		saveRule: async (input) => (await repository()).saveRule(input),
		deleteRule: async (input) => (await repository()).deleteRule(input),
		recordError: async (message) => (await repository()).recordError(message),
	};

	const manager = createDictionaryManager({
		repository: lazyRepository,
		builtinValues: options.builtinValues,
	});

	function active(rules: readonly OverlayRule[]): OverlayRule[] {
		return rules.filter((rule) => rule.enabled);
	}

	// The manager already turns every storage fault into an empty snapshot, so answering this can
	// not fail a request that only wants to know what the overlay can do.
	async function state(): Promise<DictionaryStateResult> {
		const snapshot = await manager.snapshot();
		const enabled = active(snapshot.rules);

		return {
			fingerprint: snapshot.fingerprint,
			builtinDigest: snapshot.builtinDigest,
			revision: snapshot.revision,
			ruleCount: enabled.length,
			pairCount: new Set(enabled.map((rule) => pairKey(rule))).size,
			mapperId: mapper.id,
			canMapPartial: mapper.canMapPartial,
		};
	}

	function close(): void {
		closed = true;

		if (database !== null) {
			database.close();
			database = null;
		}

		opening = null;
	}

	return {
		overlay: { snapshot: manager.snapshot, mapper },
		state,
		manager,
		close,
	};
}
