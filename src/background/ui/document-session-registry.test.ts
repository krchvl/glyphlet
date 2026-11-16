import { describe, expect, it, vi } from 'vitest';

import { createDocumentSessionRegistry } from './document-session-registry';
import type { SessionStorageArea } from './document-session-registry';

function createStorage(initial: Record<string, unknown> = {}) {
	const data = { ...initial };

	const area: SessionStorageArea = {
		get: vi.fn(async (key: string) => ({ [key]: data[key] })),
		set: vi.fn(async (items: Record<string, unknown>) => {
			Object.assign(data, items);
		}),
	};

	return { area, data };
}

describe('createDocumentSessionRegistry', () => {
	it('registers, reads and clears sessions', async () => {
		const { area } = createStorage();
		const registry = createDocumentSessionRegistry(area);

		await registry.register(7, { sessionId: 's1', documentId: 'd1' });

		expect(await registry.check(7, { sessionId: 's1' })).toBe('ok');
		expect(await registry.get(7)).toEqual({ sessionId: 's1', documentId: 'd1' });

		await registry.clearTab(7);

		expect(await registry.check(7, { sessionId: 's1' })).toBe('unknown');
	});

	it('detects a stale session and a changed document id', async () => {
		const { area } = createStorage();
		const registry = createDocumentSessionRegistry(area);

		await registry.register(7, { sessionId: 's2', documentId: 'd2' });

		expect(await registry.check(7, { sessionId: 's1' })).toBe('stale');
		expect(await registry.check(7, { sessionId: 's2', documentId: 'd1' })).toBe('stale');
		expect(await registry.check(7, { sessionId: 's2', documentId: 'd2' })).toBe('ok');
	});

	it('restores persisted sessions after a background restart', async () => {
		const { area } = createStorage();
		const first = createDocumentSessionRegistry(area);

		await first.register(7, { sessionId: 's1' });

		const second = createDocumentSessionRegistry(area);

		expect(await second.check(7, { sessionId: 's1' })).toBe('ok');
	});

	it('keeps working in memory when session storage is unavailable', async () => {
		const registry = createDocumentSessionRegistry(null);

		await registry.register(7, { sessionId: 's1' });

		expect(await registry.check(7, { sessionId: 's1' })).toBe('ok');
	});

	it('ignores malformed persisted entries', async () => {
		const { area } = createStorage({
			'banner:documentSessions': {
				'7': { sessionId: 's1' },
				bad: { sessionId: 's2' },
				'8': { sessionId: 42 },
			},
		});
		const registry = createDocumentSessionRegistry(area);

		expect(await registry.get(7)).toEqual({ sessionId: 's1' });
		expect(await registry.get(8)).toBeUndefined();
		expect(await registry.get(Number.NaN)).toBeUndefined();
	});
});
