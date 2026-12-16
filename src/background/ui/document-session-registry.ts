export type DocumentSession = {
	sessionId: string;
	documentId?: string;
};

export type DocumentSessionStatus = 'ok' | 'unknown' | 'stale';

export type DocumentSessionRegistry = {
	ready: () => Promise<void>;
	register: (tabId: number, session: DocumentSession, frameId?: number) => Promise<void>;
	check: (
		tabId: number,
		session: DocumentSession,
		frameId?: number,
	) => Promise<DocumentSessionStatus>;
	get: (tabId: number, frameId?: number) => Promise<DocumentSession | undefined>;
	clearFrame: (tabId: number, frameId: number) => Promise<void>;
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

function parseSessions(value: unknown): Map<string, DocumentSession> {
	const sessions = new Map<string, DocumentSession>();

	if (typeof value !== 'object' || value === null) {
		return sessions;
	}

	for (const [rawTabId, rawSession] of Object.entries(value)) {
		if (!/^\d+(?::\d+)?$/.test(rawTabId)) continue;

		const [tabKey, frameKey = '0'] = rawTabId.split(':');
		const tabId = Number(tabKey);
		const frameId = Number(frameKey);

		if (
			!Number.isInteger(frameId) ||
			frameId < 0 ||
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

		sessions.set(`${tabId}:${frameId}`, {
			sessionId,
			...(typeof documentId === 'string' && documentId !== '' ? { documentId } : {}),
		});
	}

	return sessions;
}

export function createDocumentSessionRegistry(
	storage: SessionStorageArea | null = defaultSessionStorage(),
): DocumentSessionRegistry {
	let sessions = new Map<string, DocumentSession>();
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
			stored[tabId.endsWith(':0') ? tabId.slice(0, -2) : tabId] = session;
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

	const register = async (tabId: number, session: DocumentSession, frameId = 0): Promise<void> => {
		await ensureLoaded();

		sessions.set(`${tabId}:${frameId}`, session);
		await persist();
	};

	const check = async (
		tabId: number,
		session: DocumentSession,
		frameId = 0,
	): Promise<DocumentSessionStatus> => {
		await ensureLoaded();

		const current = sessions.get(`${tabId}:${frameId}`);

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

	const get = async (tabId: number, frameId = 0): Promise<DocumentSession | undefined> => {
		await ensureLoaded();

		return sessions.get(`${tabId}:${frameId}`);
	};

	const clearFrame = async (tabId: number, frameId: number): Promise<void> => {
		await ensureLoaded();

		if (sessions.delete(`${tabId}:${frameId}`)) {
			await persist();
		}
	};

	const clearTab = async (tabId: number): Promise<void> => {
		await ensureLoaded();

		for (const key of sessions.keys()) {
			if (key.startsWith(`${tabId}:`)) {
				sessions.delete(key);
			}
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
		clearFrame,
		clearTab,
		clearAll,
	};
}
