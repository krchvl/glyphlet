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
	it('completes a registration only after its persistence attempt settles', async () => {
		const data: Record<string, unknown> = {};
		let releaseSet: () => void = () => {};
		const setGate = new Promise<void>((resolve) => {
			releaseSet = resolve;
		});

		const area: SessionStorageArea = {
			get: vi.fn(async (key: string) => ({ [key]: data[key] })),
			set: vi.fn(async (items: Record<string, unknown>) => {
				await setGate;
				Object.assign(data, items);
			}),
		};

		const registry = createDocumentSessionRegistry(area);

		let registered = false;
		const registration = registry.register(7, { sessionId: 's1' }).then(() => {
			registered = true;
		});

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(registered).toBe(false);

		releaseSet();
		await registration;

		expect(registered).toBe(true);
		expect(data['banner:documentSessions']).toEqual({ 7: { sessionId: 's1' } });
	});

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

describe('frame session migration', () => {
	it('reads old tab records as frame zero and persists independent frame sessions', async () => {
		const { area } = createStorage({
			'banner:documentSessions': { '7': { sessionId: 'main', documentId: 'top-document' } },
		});
		const registry = createDocumentSessionRegistry(area);
		await registry.register(7, { sessionId: 'child', documentId: 'child-document' }, 3);
		const recovered = createDocumentSessionRegistry(area);
		expect(await recovered.get(7)).toEqual({ sessionId: 'main', documentId: 'top-document' });
		expect(await recovered.check(7, { sessionId: 'main' }, 3)).toBe('stale');
		expect(await recovered.get(7, 3)).toEqual({ sessionId: 'child', documentId: 'child-document' });
		await recovered.clearFrame(7, 3);
		expect(await recovered.get(7)).toBeDefined();
		expect(await recovered.get(7, 3)).toBeUndefined();
		await recovered.register(7, { sessionId: 'another' }, 4);
		await recovered.clearTab(7);
		expect(await recovered.get(7)).toBeUndefined();
		expect(await recovered.get(7, 4)).toBeUndefined();
	});
});
