import { describe, expect, it, vi } from 'vitest';

import { createOffscreenDocumentSession } from './offscreen-document-session';

const CONTEXT_URL = browser.runtime.getURL('/offscreen.html');

describe('createOffscreenDocumentSession', () => {
	it('closes a document whose creation completed after the retain deadline', async () => {
		const calls: string[] = [];
		const state = { exists: false };
		let releaseCreate: (() => void) | null = null;
		const createGate = new Promise<void>((resolve) => {
			releaseCreate = resolve;
		});

		const session = createOffscreenDocumentSession({
			offscreenApi: {
				createDocument: async (params) => {
					calls.push(`create:${params.url}`);
					await createGate;
					state.exists = true;
				},
				closeDocument: async () => {
					calls.push('close');
					state.exists = false;
				},
			},
			discovery: {
				getContexts: async () => (state.exists ? [{ documentUrl: CONTEXT_URL }] : []),
			},
			ensureBudgetMs: 20,
		});

		await expect(session.retain()).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });
		expect(calls.filter((call) => call === 'close')).toHaveLength(0);

		releaseCreate!();

		// The abandoned creation completed with no remaining user: the session
		// must close the document instead of leaking it.
		await vi.waitFor(() => {
			expect(calls).toContain('close');
		});
		expect(state.exists).toBe(false);
	});

	it('keeps the document open when the late creation has a new owner', async () => {
		const calls: string[] = [];
		const state = { exists: false };
		let releaseCreate: (() => void) | null = null;
		const createGate = new Promise<void>((resolve) => {
			releaseCreate = resolve;
		});

		const session = createOffscreenDocumentSession({
			offscreenApi: {
				createDocument: async (params) => {
					calls.push(`create:${params.url}`);
					await createGate;
					state.exists = true;
				},
				closeDocument: async () => {
					calls.push('close');
					state.exists = false;
				},
			},
			discovery: {
				getContexts: async () => (state.exists ? [{ documentUrl: CONTEXT_URL }] : []),
			},
			ensureBudgetMs: 20,
		});

		await expect(session.retain()).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });

		// A new user retains while the first creation is still in flight.
		const secondRetain = session.retain();
		releaseCreate!();

		await secondRetain;
		await new Promise((resolve) => setTimeout(resolve, 20));

		// The second owner's creation may run its own createDocument (the first
		// attempt was abandoned); what matters is that the document stays open.
		expect(calls.filter((call) => call === 'close')).toHaveLength(0);
		expect(state.exists).toBe(true);
	});

	it('recreates a document that was closed externally without a release', async () => {
		const calls: string[] = [];
		const state = { exists: false };

		const session = createOffscreenDocumentSession({
			offscreenApi: {
				createDocument: async () => {
					calls.push('create');
					state.exists = true;
				},
				closeDocument: async () => {
					calls.push('close');
					state.exists = false;
				},
			},
			discovery: {
				getContexts: async () => (state.exists ? [{ documentUrl: CONTEXT_URL }] : []),
			},
		});

		await session.retain();
		expect(calls).toEqual(['create']);

		state.exists = false;

		await session.retain();

		expect(calls.filter((call) => call === 'create')).toHaveLength(2);
	});
});
