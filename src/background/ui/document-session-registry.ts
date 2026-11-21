export type DocumentSession = {
	sessionId: string;
	documentId?: string;
};

export type DocumentSessionStatus = 'ok' | 'unknown' | 'stale';

export type DocumentSessionRegistry = {
	ready: () => Promise<void>;
	register: (tabId: number, session: DocumentSession) => Promise<void>;
	check: (tabId: number, session: DocumentSession) => Promise<DocumentSessionStatus>;
	get: (tabId: number) => Promise<DocumentSession | undefined>;
	clearTab: (tabId: number) => Promise<void>;
	clearAll: () => Promise<void>;
};

export type SessionStorageArea = {
	get: (key: string) => Promise<Record<string, unknown>>;
	set: (items: Record<string, unknown>) => Promise<void>;
};

const STORAGE_KEY = 'banner:documentSessions';

type StoredSessions = Record<string, DocumentSession>;

function defaultSessionStorage(): SessionStorageArea | null {
	try {
		return (browser.storage as { session?: SessionStorageArea }).session ?? null;
	} catch {
		return null;
	}
}

function parseSessions(value: unknown): Map<number, DocumentSession> {
	const sessions = new Map<number, DocumentSession>();

	if (typeof value !== 'object' || value === null) {
		return sessions;
	}

	for (const [rawTabId, rawSession] of Object.entries(value)) {
		const tabId = Number.parseInt(rawTabId, 10);

		if (
			!Number.isInteger(tabId) ||
			tabId < 0 ||
			typeof rawSession !== 'object' ||
			rawSession === null
		) {
			continue;
		}

		const sessionId = (rawSession as { sessionId?: unknown }).sessionId;
		const documentId = (rawSession as { documentId?: unknown }).documentId;

		if (typeof sessionId !== 'string' || sessionId === '') {
			continue;
		}

		sessions.set(tabId, {
			sessionId,
			...(typeof documentId === 'string' && documentId !== '' ? { documentId } : {}),
		});
	}

	return sessions;
}

export function createDocumentSessionRegistry(
	storage: SessionStorageArea | null = defaultSessionStorage(),
): DocumentSessionRegistry {
	let sessions = new Map<number, DocumentSession>();
	let loadPromise: Promise<void> | null = null;
	let writeChain: Promise<void> = Promise.resolve();

	// Mutations await their persistence attempt before completing: a caller that
	// observed the registration must not race a service-worker restart against
	// an unwritten record. A rejected write is tolerated (the in-memory session
	// stays authoritative for this worker lifetime); only restart recovery
	// degrades, so the failure is not surfaced to the page.
	const persist = (): Promise<void> => {
		if (!storage) {
			return Promise.resolve();
		}

		const stored: StoredSessions = {};

		for (const [tabId, session] of sessions) {
			stored[String(tabId)] = session;
		}

		writeChain = writeChain
			.then(() => storage.set({ [STORAGE_KEY]: stored }))
			.catch(() => undefined);

		return writeChain;
	};

	const ensureLoaded = async (): Promise<void> => {
		if (!loadPromise) {
			loadPromise = (async () => {
				if (!storage) {
					return;
				}

				try {
					const stored = await storage.get(STORAGE_KEY);

					sessions = parseSessions(stored[STORAGE_KEY]);
				} catch {
					sessions = new Map();
				}
			})();
		}

		await loadPromise;
	};

	const register = async (tabId: number, session: DocumentSession): Promise<void> => {
		await ensureLoaded();

		sessions.set(tabId, session);
		await persist();
	};

	const check = async (tabId: number, session: DocumentSession): Promise<DocumentSessionStatus> => {
		await ensureLoaded();

		const current = sessions.get(tabId);

		if (!current) {
			return 'unknown';
		}

		if (current.sessionId !== session.sessionId) {
			return 'stale';
		}

		if (
			current.documentId !== undefined &&
			session.documentId !== undefined &&
			current.documentId !== session.documentId
		) {
			return 'stale';
		}

		return 'ok';
	};

	const get = async (tabId: number): Promise<DocumentSession | undefined> => {
		await ensureLoaded();

		return sessions.get(tabId);
	};

	const clearTab = async (tabId: number): Promise<void> => {
		await ensureLoaded();

		if (!sessions.delete(tabId)) {
			return;
		}

		await persist();
	};

	const clearAll = async (): Promise<void> => {
		await ensureLoaded();

		if (sessions.size === 0) {
			return;
		}

		sessions.clear();
		await persist();
	};

	return {
		ready: ensureLoaded,
		register,
		check,
		get,
		clearTab,
		clearAll,
	};
}
