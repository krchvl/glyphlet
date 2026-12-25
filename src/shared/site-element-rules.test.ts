import { describe, expect, it, vi } from 'vitest';

import {
	ELEMENT_RULES_LIMITS,
	ELEMENT_RULES_STORAGE_KEY,
	createElementRuleStore,
	parseSiteElementRules,
} from './site-element-rules';
import type { ElementRule } from './site-element-rules';

function rule(overrides: Partial<ElementRule> = {}): ElementRule {
	return {
		id: 'rule-1',
		selector: 'nav > ul',
		label: 'Navigation · nav',
		enabled: true,
		createdAt: 1_700_000_000_000,
		...overrides,
	};
}

function createStorageStub() {
	const data: Record<string, unknown> = {};

	return {
		data,
		area: {
			get: vi.fn(async (keys: string[]) => {
				const snapshot: Record<string, unknown> = {};

				for (const key of keys) {
					snapshot[key] = data[key];
				}

				return snapshot;
			}),
			set: vi.fn(async (items: Record<string, unknown>) => {
				Object.assign(data, items);
			}),
		},
	};
}

describe('parseSiteElementRules', () => {
	it('keeps valid rules grouped by origin', () => {
		expect(
			parseSiteElementRules({
				'https://example.com': [rule(), rule({ id: 'rule-2', enabled: false })],
			}),
		).toEqual({
			'https://example.com': [rule(), rule({ id: 'rule-2', enabled: false })],
		});
	});

	it('drops malformed entries, duplicate ids and prototype keys', () => {
		expect(
			parseSiteElementRules({
				'https://example.com': [
					rule(),
					rule(),
					rule({ id: '' }),
					rule({ id: 'blank', selector: '   ' }),
					rule({ id: 'long', selector: 'a'.repeat(ELEMENT_RULES_LIMITS.maxSelectorLength + 1) }),
					rule({ id: 'no-enabled', enabled: undefined as unknown as boolean }),
					rule({ id: 'bad-date', createdAt: Number.NaN }),
					'not-a-rule',
				],
				'https://empty.example': [],
				'https://not-a-list.example': { rule: rule() },
				'': [rule()],
				__proto__: [rule()],
			}),
		).toEqual({ 'https://example.com': [rule()] });
		expect(parseSiteElementRules(null)).toEqual({});
	});

	it('caps the number of rules per origin', () => {
		const rules = Array.from({ length: ELEMENT_RULES_LIMITS.maxRulesPerOrigin + 5 }, (_, index) =>
			rule({ id: `rule-${index}` }),
		);
		const parsed = parseSiteElementRules({ 'https://example.com': rules });

		expect(parsed['https://example.com']).toHaveLength(ELEMENT_RULES_LIMITS.maxRulesPerOrigin);
	});
});

describe('createElementRuleStore', () => {
	it('adds, toggles and removes rules per origin without touching other origins', async () => {
		const { area, data } = createStorageStub();
		const store = createElementRuleStore(area);

		await store.add('https://example.com', rule());
		await store.add('https://other.example', rule({ id: 'other' }));

		expect(await store.readOrigin('https://example.com')).toEqual([rule()]);
		expect(await store.readOrigin('https://other.example')).toEqual([rule({ id: 'other' })]);

		expect(await store.setEnabled('https://example.com', 'rule-1', false)).toEqual([
			rule({ enabled: false }),
		]);
		expect(data[ELEMENT_RULES_STORAGE_KEY]).toEqual({
			'https://example.com': [rule({ enabled: false })],
			'https://other.example': [rule({ id: 'other' })],
		});

		expect(await store.remove('https://example.com', 'rule-1')).toEqual([]);
		expect(data[ELEMENT_RULES_STORAGE_KEY]).toEqual({
			'https://other.example': [rule({ id: 'other' })],
		});
	});

	it('replaces a rule with the same id instead of duplicating it', async () => {
		const { area } = createStorageStub();
		const store = createElementRuleStore(area);

		await store.add('https://example.com', rule());
		await store.add(
			'https://example.com',
			rule({ selector: '#comments', label: 'Comments · div' }),
		);

		expect(await store.readOrigin('https://example.com')).toEqual([
			rule({ selector: '#comments', label: 'Comments · div' }),
		]);
	});

	it('serializes concurrent read-modify-write cycles', async () => {
		const { area } = createStorageStub();
		const store = createElementRuleStore(area);

		await Promise.all([
			store.add('https://example.com', rule({ id: 'a' })),
			store.add('https://example.com', rule({ id: 'b' })),
			store.add('https://example.com', rule({ id: 'c' })),
		]);

		const stored = await store.readOrigin('https://example.com');

		expect(stored.map((entry) => entry.id).sort()).toEqual(['a', 'b', 'c']);
	});

	it('caps the stored rules per origin', async () => {
		const { area } = createStorageStub();
		const store = createElementRuleStore(area);

		for (let index = 0; index < ELEMENT_RULES_LIMITS.maxRulesPerOrigin + 2; index += 1) {
			await store.add('https://example.com', rule({ id: `rule-${index}` }));
		}

		expect(await store.readOrigin('https://example.com')).toHaveLength(
			ELEMENT_RULES_LIMITS.maxRulesPerOrigin,
		);
	});
});
