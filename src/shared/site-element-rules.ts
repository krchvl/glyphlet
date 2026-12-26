export type ElementRule = {
	id: string;
	selector: string;
	label: string;
	enabled: boolean;
	createdAt: number;
};

// Rules are keyed by the document origin they were picked on, not by a language
// pair: the same excluded region must stay excluded when the page is translated
// in another direction.
export type SiteElementRules = Record<string, ElementRule[]>;

export const ELEMENT_RULES_STORAGE_KEY = 'page:elementRules';

export const ELEMENT_RULES_LIMITS = {
	maxRulesPerOrigin: 100,
	maxSelectorLength: 400,
	maxLabelLength: 80,
} as const;

type StorageArea = {
	get: (keys: string[]) => Promise<Record<string, unknown>>;
	set: (items: Record<string, unknown>) => Promise<void>;
};

export type ElementRuleStore = {
	readOrigin: (origin: string) => Promise<ElementRule[]>;
	// Every origin that still holds rules, so a settings screen can list the
	// sites without knowing them in advance.
	list: () => Promise<SiteElementRules>;
	add: (origin: string, rule: ElementRule) => Promise<ElementRule[]>;
	setEnabled: (origin: string, id: string, enabled: boolean) => Promise<ElementRule[]>;
	remove: (origin: string, id: string) => Promise<ElementRule[]>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidSelectorText(value: unknown): value is string {
	return (
		typeof value === 'string' &&
		value.trim().length > 0 &&
		value.length <= ELEMENT_RULES_LIMITS.maxSelectorLength
	);
}

function parseRule(value: unknown): ElementRule | null {
	if (!isRecord(value)) {
		return null;
	}

	if (
		typeof value.id !== 'string' ||
		value.id === '' ||
		!isValidSelectorText(value.selector) ||
		typeof value.label !== 'string' ||
		value.label.length > ELEMENT_RULES_LIMITS.maxLabelLength ||
		typeof value.enabled !== 'boolean' ||
		typeof value.createdAt !== 'number' ||
		!Number.isFinite(value.createdAt)
	) {
		return null;
	}

	return {
		id: value.id,
		selector: value.selector,
		label: value.label,
		enabled: value.enabled,
		createdAt: value.createdAt,
	};
}

export function parseSiteElementRules(value: unknown): SiteElementRules {
	const sites: SiteElementRules = {};

	if (!isRecord(value)) {
		return sites;
	}

	for (const [origin, entries] of Object.entries(value)) {
		if (origin === '' || origin === '__proto__' || !Array.isArray(entries)) {
			continue;
		}

		const rules: ElementRule[] = [];
		const seen = new Set<string>();

		for (const entry of entries) {
			const rule = parseRule(entry);

			if (!rule || seen.has(rule.id)) {
				continue;
			}

			seen.add(rule.id);
			rules.push(rule);

			if (rules.length >= ELEMENT_RULES_LIMITS.maxRulesPerOrigin) {
				break;
			}
		}

		if (rules.length > 0) {
			sites[origin] = rules;
		}
	}

	return sites;
}

function defaultStorageArea(): StorageArea {
	return browser.storage.local as unknown as StorageArea;
}

export function createElementRuleStore(area: StorageArea = defaultStorageArea()): ElementRuleStore {
	let writeChain: Promise<unknown> = Promise.resolve();

	const serializeWrite = <T>(operation: () => Promise<T>): Promise<T> => {
		const run = writeChain.then(operation, operation);
		writeChain = run.then(
			() => undefined,
			() => undefined,
		);

		return run;
	};

	const readAll = async (): Promise<SiteElementRules> => {
		const stored = await area.get([ELEMENT_RULES_STORAGE_KEY]);

		return parseSiteElementRules(stored[ELEMENT_RULES_STORAGE_KEY]);
	};

	const readOrigin = async (origin: string): Promise<ElementRule[]> => {
		const sites = await readAll();

		return sites[origin] ?? [];
	};

	const writeOrigin = (
		origin: string,
		update: (rules: ElementRule[]) => ElementRule[],
	): Promise<ElementRule[]> =>
		serializeWrite(async () => {
			const sites = await readAll();
			const next = update(sites[origin] ?? []).slice(0, ELEMENT_RULES_LIMITS.maxRulesPerOrigin);
			const updated: SiteElementRules = { ...sites };

			if (next.length === 0) {
				delete updated[origin];
			} else {
				updated[origin] = next;
			}

			await area.set({ [ELEMENT_RULES_STORAGE_KEY]: updated });

			return next;
		});

	const add = (origin: string, rule: ElementRule): Promise<ElementRule[]> =>
		writeOrigin(origin, (rules) => [...rules.filter((existing) => existing.id !== rule.id), rule]);

	const setEnabled = (origin: string, id: string, enabled: boolean): Promise<ElementRule[]> =>
		writeOrigin(origin, (rules) =>
			rules.map((rule) => (rule.id === id ? { ...rule, enabled } : rule)),
		);

	const remove = (origin: string, id: string): Promise<ElementRule[]> =>
		writeOrigin(origin, (rules) => rules.filter((rule) => rule.id !== id));

	return { readOrigin, list: readAll, add, setEnabled, remove };
}
