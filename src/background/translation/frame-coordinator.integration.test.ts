// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTransport } from '@/shared/transport';
import { createMemoryChannelPair } from '@/shared/transport/testing';
import type { ContentController } from '@/content/content-controller';
import { createPageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import type { PageTranslationRuntime } from '@/content/page-translation/controller/content-wiring';
import { createDocumentSessionRegistry } from '../ui/document-session-registry';
import { createFrameCoordinator } from './frame-coordinator';
import type { BrowserFrame, FrameNavigation, FrameNavigationApi } from './frame-coordinator';
import { createTranslationAdmission } from './translation-admission';
import type { TranslationService } from './translation-service';

const cleanups: Array<() => void> = [];
afterEach(() => {
	cleanups.splice(0).forEach((cleanup) => cleanup());
	document.body.replaceChildren();
});
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function harness(options: { documentIds?: boolean } = {}) {
	document.body.innerHTML = '<p>Main document.</p>';
	document.documentElement.lang = 'en';
	let frames: BrowserFrame[] = [];
	const endpoints = new Map<
		number,
		{
			sessionId: string;
			runtime: PageTranslationRuntime;
			channel: ReturnType<typeof createMemoryChannelPair>[0];
			doc: Document;
		}
	>();
	const committed = new Set<(event: FrameNavigation) => void>();
	const completed = new Set<(event: FrameNavigation) => void>();
	const navigation: FrameNavigationApi = {
		getAllFrames: vi.fn(async () => frames),
		onCommitted: {
			addListener: (listener) => {
				committed.add(listener);
			},
			removeListener: (listener) => {
				committed.delete(listener);
			},
		},
		onCompleted: {
			addListener: (listener) => {
				completed.add(listener);
			},
			removeListener: (listener) => {
				completed.delete(listener);
			},
		},
	};
	const persisted: Record<string, unknown> = {};
	const storage = {
		get: async (key: string) => ({ [key]: persisted[key] }),
		set: async (items: Record<string, unknown>) => {
			Object.assign(persisted, structuredClone(items));
		},
	};
	let sessions = createDocumentSessionRegistry(storage);
	let held = false;
	const releases: Array<() => void> = [];
	let active = 0;
	let peak = 0;
	const service: TranslationService = {
		start: vi.fn(async (payload) => {
			active += 1;
			peak = Math.max(peak, active);
			if (held) await new Promise<void>((resolve) => releases.push(resolve));
			active -= 1;
			return {
				translatedText: `ES ${payload.text}`,
				sourceLanguage: 'en',
				targetLanguage: 'es',
				route: { languages: ['en', 'es'], modelIds: ['en-es'] },
			};
		}),
		cancel: vi.fn(async () => ({ cancelled: true })),
	};
	const admission = createTranslationAdmission(service);
	const dependencies: Parameters<typeof createFrameCoordinator>[0] = {
		navigation,
		sessions,
		storage,
		canAddressDocument: options.documentIds !== false,
		hasAccess: async () => true,
		cancelDocument: admission.cancelDocument,
		inject: vi.fn(async () => {
			throw new Error('Host access denied.');
		}),
		sendMessage: async (_tabId, message, target) => {
			const actual = frames.find((frame) => frame.frameId === target.frameId);
			const endpoint = endpoints.get(target.frameId);
			if (!endpoint || !actual || (target.documentId && target.documentId !== actual.documentId))
				throw new Error('No such document.');
			return endpoint.channel.send(message);
		},
	};
	let coordinator = createFrameCoordinator(dependencies);
	cleanups.push(() => {
		coordinator.destroy();
		endpoints.forEach((entry) => entry.runtime.dispose());
	});

	async function add(id: number, text: string, lang = 'en') {
		const iframe = id === 0 ? undefined : document.createElement('iframe');
		if (iframe) document.body.append(iframe);
		const doc = iframe?.contentDocument ?? document;
		const view = iframe?.contentWindow ?? window;
		doc.body.innerHTML = `<p>${text}</p>`;
		doc.documentElement.lang = lang;
		const sessionId = crypto.randomUUID();
		const frame: BrowserFrame = {
			frameId: id,
			parentFrameId: id === 0 ? -1 : 0,
			url: `https://${id}.example/page`,
			...(options.documentIds === false ? {} : { documentId: crypto.randomUUID() }),
		};
		frames = [...frames.filter((entry) => entry.frameId !== id), frame];
		const [channel, receiving] = createMemoryChannelPair();
		const transport = createTransport(receiving);
		const sender = {
			extensionId: browser.runtime.id,
			tabId: 7,
			frameId: id,
			documentId: frame.documentId,
		};
		const send = (async (type: string, payload: unknown, options?: { requestId?: string }) => {
			if (type === 'translation.start') {
				const request = payload as Parameters<TranslationService['start']>[0];
				await coordinator.authorize(request, { sender, requestId: options!.requestId! });
				return admission.start(
					request,
					options!.requestId!,
					`tab:7:frame:${id}:document:${frame.documentId}:session:${sessionId}`,
					() => coordinator.authorize(request, { sender, requestId: options!.requestId! }),
				);
			}
			if (type === 'translation.cancel')
				return {
					cancelled: await admission.cancelOwned(
						(payload as { targetRequestId: string }).targetRequestId,
						`tab:7:frame:${id}:document:${frame.documentId}:session:${sessionId}`,
					),
				};
			return { registered: true };
		}) as ContentController['send'];
		const runtime = createPageTranslationRuntime(
			{ registerHandler: transport.onRequest },
			send,
			sessionId,
			{ view, document: doc, MutationObserver: window.MutationObserver },
		);
		endpoints.set(id, { runtime, channel, doc, sessionId });
		await sessions.register(7, { sessionId, documentId: frame.documentId }, id);
		cleanups.push(() => {
			runtime.dispose();
			transport.destroy();
			iframe?.remove();
		});
		return endpoints.get(id)!;
	}

	async function start() {
		const generation = await coordinator.reserve(7);
		return coordinator.start(
			7,
			{
				tabId: 7,
				sessionId: endpoints.get(0)?.sessionId,
				sourceLanguage: 'en',
				targetLanguage: 'es',
			},
			generation,
		);
	}

	return {
		add,
		start,
		service,
		admission,
		navigation,
		get sessions() {
			return sessions;
		},
		dependencies,
		endpoints,
		committed,
		completed,
		persisted,
		get coordinator() {
			return coordinator;
		},
		get peak() {
			return peak;
		},
		hold() {
			held = true;
		},
		async release() {
			held = false;
			for (let i = 0; i < 12; i++) {
				releases.splice(0).forEach((release) => release());
				await flush();
			}
		},
		remove(id: number) {
			frames = frames.filter((frame) => frame.frameId !== id);
		},
		deny(id: number) {
			frames.push({ frameId: id, parentFrameId: 0, url: 'https://denied.example' });
		},
		restart() {
			coordinator.destroy();
			sessions = createDocumentSessionRegistry(storage);
			dependencies.sessions = sessions;
			coordinator = createFrameCoordinator(dependencies);
		},
	};
}

describe('tab translation across real document runtimes', () => {
	it('registers initial documents before a tab translation run exists', async () => {
		const h = harness();
		const main = await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		await h.coordinator.register(7, 0, main.sessionId);
		await h.coordinator.register(7, 1, child.sessionId);

		expect((await h.coordinator.state(7))?.state).toBe('idle');
		await h.start();
		await vi.waitFor(() => expect(child.doc.body.textContent).toBe('ES Child document.'));
		expect((await h.coordinator.state(7))?.counts.applied).toBe(2);
	});

	it('translates both documents once and restores their original DOM', async () => {
		const h = harness();
		const main = await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		await h.start();
		await flush();
		expect(main.doc.body.textContent).toContain('ES Main document.');
		expect(child.doc.body.textContent).toBe('ES Child document.');
		expect(h.service.start).toHaveBeenCalledTimes(2);
		await Promise.all([h.coordinator.sync(7), h.coordinator.sync(7)]);
		expect(h.service.start).toHaveBeenCalledTimes(2);
		expect((await h.coordinator.state(7))?.counts.applied).toBe(2);
		expect(await h.coordinator.finish(7, true)).toBe(true);
		expect(child.doc.body.textContent).toBe('Child document.');
	});

	it('rejects late results across Cancel → Restore → Translate', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		h.hold();
		await h.start();
		await flush();
		await h.coordinator.finish(7, false);
		await h.coordinator.finish(7, true);
		await h.start();
		await h.release();
		await vi.waitFor(() => expect(child.doc.body.textContent).toBe('ES Child document.'));
		expect((await h.coordinator.state(7))?.state).toBe('translated');
	});

	it('adds and removes documents, isolates denied frames, and stops joining after cancel', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		await h.start();
		const child = await h.add(1, 'Child document.');
		h.deny(8);
		await h.coordinator.sync(7);
		await flush();
		expect(child.doc.body.textContent).toBe('ES Child document.');
		h.remove(1);
		await h.coordinator.sync(7);
		expect((await h.coordinator.state(7))?.counts.applied).toBe(1);
		await h.coordinator.finish(7, false);
		const later = await h.add(2, 'Later document.');
		await h.coordinator.sync(7);
		expect(later.doc.body.textContent).toBe('Later document.');
	});

	it('recovers runtime state without retranslation after background restart', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		await h.start();
		await flush();
		h.restart();
		expect((await h.coordinator.state(7))?.counts.applied).toBe(2);
		expect(h.service.start).toHaveBeenCalledTimes(2);
		expect(await h.coordinator.finish(7, true)).toBe(true);
		expect(child.doc.body.textContent).toBe('Child document.');
	});

	it('uses the document language policy and includes no phantom progress for denied frames', async () => {
		const h = harness();
		await h.add(0, 'Main document.', 'en-US');
		const child = await h.add(1, 'Bonjour.', 'fr');
		h.deny(2);
		await h.start();
		await flush();
		expect(child.doc.body.textContent).toBe('Bonjour.');
		const state = await h.coordinator.state(7);
		expect(state?.counts).toEqual({ applied: 1, skipped: 1, deferred: 0, failed: 0 });
		expect(state?.progress).toEqual({ completed: 2, total: 2, percentage: 100 });
	});

	it('bounds admission with 50 documents and cancels queued work', async () => {
		const h = harness();
		for (let id = 0; id < 50; id++) await h.add(id, `Document ${id}.`);
		h.hold();
		await h.start();
		await flush();
		expect(h.peak).toBe(4);
		expect(h.service.start).toHaveBeenCalledTimes(4);
		await h.coordinator.finish(7, false);
		await h.release();
		expect(h.service.start).toHaveBeenCalledTimes(4);
	});

	it('keeps the document session across a same-document navigation commit', async () => {
		const h = harness();
		const main = await h.add(0, 'Main document.');
		await h.start();
		const [frame] = (await h.navigation.getAllFrames({ tabId: 7 }))!;

		h.committed.forEach((listener) =>
			listener({ tabId: 7, frameId: 0, documentId: frame!.documentId }),
		);
		await flush();

		expect((await h.sessions.get(7))?.sessionId).toBe(main.sessionId);
		expect((await h.coordinator.state(7))?.hasAppliedContent).toBe(true);
	});

	it('invalidates the document session when the committed document changed', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		await h.start();

		h.committed.forEach((listener) =>
			listener({ tabId: 7, frameId: 0, documentId: 'replacement-document' }),
		);
		await flush();

		expect(await h.sessions.get(7)).toBeUndefined();
	});

	it('does not accept an old hello after frameId has been reused', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		const old = await h.add(1, 'Old document.');
		await h.start();
		h.committed.forEach((listener) => listener({ tabId: 7, frameId: 1 }));
		const current = await h.add(1, 'New document.');
		await expect(h.coordinator.register(7, 1, old.sessionId)).rejects.toMatchObject({
			code: 'STALE_DOCUMENT_SESSION',
		});
		await h.coordinator.sync(7);
		await flush();
		expect(current.doc.body.textContent).toBe('ES New document.');
	});
});

describe('frame lifecycle races and large documents', () => {
	it.each([true, false])(
		'preserves a replacement child registration while navigation cancellation settles (documentIds=%s)',
		async (documentIds) => {
			const h = harness({ documentIds });
			await h.add(0, 'Main document.');
			const old = await h.add(1, 'Old child.');
			await h.start();
			await vi.waitFor(() => expect(old.doc.body.textContent).toBe('ES Old child.'));
			let release!: () => void;
			h.dependencies.cancelDocument = vi.fn(
				() => new Promise<void>((resolve) => (release = resolve)),
			);

			old.runtime.dispose();
			h.committed.forEach((listener) => listener({ tabId: 7, frameId: 1 }));
			await vi.waitFor(() => expect(release).toBeTypeOf('function'));
			const current = await h.add(1, 'New child.');
			await h.coordinator.register(7, 1, current.sessionId);
			await h.coordinator.sync(7);
			await vi.waitFor(() => expect(current.doc.body.textContent).toBe('ES New child.'));
			release();
			await flush();
			h.dependencies.cancelDocument = h.admission.cancelDocument;

			expect((await h.sessions.get(7, 1))?.sessionId).toBe(current.sessionId);
			expect(await h.coordinator.finish(7, true)).toBe(true);
			expect(current.doc.body.textContent).toBe('New child.');
		},
	);

	it('preserves replacement tab registrations while navigation cancellation settles', async () => {
		const h = harness();
		const old = await h.add(0, 'Old main.');
		await h.start();
		let release!: () => void;
		h.dependencies.cancelDocument = vi.fn(
			() => new Promise<void>((resolve) => (release = resolve)),
		);

		old.runtime.dispose();
		h.committed.forEach((listener) => listener({ tabId: 7, frameId: 0 }));
		await vi.waitFor(() => expect(release).toBeTypeOf('function'));
		const current = await h.add(0, 'New main.');
		const child = await h.add(1, 'New child.');
		await h.coordinator.register(7, 0, current.sessionId);
		await h.coordinator.register(7, 1, child.sessionId);
		release();
		await flush();

		expect((await h.sessions.get(7))?.sessionId).toBe(current.sessionId);
		expect((await h.sessions.get(7, 1))?.sessionId).toBe(child.sessionId);
	});

	it('invalidates tab authorization and pending sync before cancellation settles on removal', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		await h.start();
		const payload = vi.mocked(h.service.start).mock.calls[0]![0];
		let release!: () => void;
		h.dependencies.cancelDocument = vi.fn(
			() => new Promise<void>((resolve) => (release = resolve)),
		);

		const clearing = h.coordinator.clear(7);
		await vi.waitFor(() => expect(release).toBeTypeOf('function'));
		const child = await h.add(1, 'Removed tab child.');
		await h.coordinator.sync(7);
		const authorization = h.coordinator.authorize(payload, {
			requestId: 'late-request',
			sender: { extensionId: browser.runtime.id, tabId: 7, frameId: 0 },
		});
		const rejected = expect(authorization).rejects.toMatchObject({
			code: 'STALE_DOCUMENT_SESSION',
		});
		release();
		await Promise.all([clearing, rejected]);

		expect(child.doc.body.textContent).toBe('Removed tab child.');
		expect(await h.coordinator.state(7)).toBeNull();
	});

	it.each([
		{ documentIds: true, pending: 'query' },
		{ documentIds: false, pending: 'query' },
		{ documentIds: true, pending: 'persistence' },
		{ documentIds: false, pending: 'persistence' },
	])(
		'rejects registration after tab removal during $pending (documentIds=$documentIds)',
		async ({ documentIds, pending }) => {
			const h = harness({ documentIds });
			const main = await h.add(0, 'Main document.');
			let release!: () => void;
			const registration = h.sessions.register;
			const register = vi.spyOn(h.sessions, 'register');

			if (pending === 'query') {
				const send = h.dependencies.sendMessage!;
				h.dependencies.sendMessage = async (...args) => {
					const response = await send(...args);
					await new Promise<void>((resolve) => (release = resolve));
					return response;
				};
			} else {
				register.mockImplementationOnce(async (...args) => {
					await registration(...args);
					await new Promise<void>((resolve) => (release = resolve));
				});
			}

			const registering = h.coordinator.register(7, 0, main.sessionId);
			const rejected = expect(registering).rejects.toMatchObject({
				code: 'STALE_DOCUMENT_SESSION',
			});
			await vi.waitFor(() => expect(release).toBeTypeOf('function'));
			await h.coordinator.clear(7);
			await h.sessions.clearTab(7);
			release();
			await rejected;

			expect(await h.coordinator.state(7)).toBeNull();
			expect(await h.sessions.get(7)).toBeUndefined();
			if (pending === 'query') expect(register).not.toHaveBeenCalled();
		},
	);

	it('rejects a hello invalidated while its registry persistence is pending', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		await h.start();
		const register = h.sessions.register;
		let release!: () => void;
		vi.spyOn(h.sessions, 'register').mockImplementationOnce(async (...args) => {
			await register(...args);
			await new Promise<void>((resolve) => (release = resolve));
		});

		const registering = h.coordinator.register(7, 1, child.sessionId);
		const rejected = expect(registering).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
		await vi.waitFor(() => expect(release).toBeTypeOf('function'));
		h.committed.forEach((listener) => listener({ tabId: 7, frameId: 1 }));
		await flush();
		release();
		await rejected;
	});

	it.each([0, 1])(
		'does not restore invalidated participants after registry persistence completes (navigation frame=%s)',
		async (frameId) => {
			const h = harness();
			await h.add(0, 'Main document.');
			await h.add(1, 'Child document.');
			await h.start();
			const register = h.sessions.register;
			let release!: () => void;
			vi.spyOn(h.sessions, 'register').mockImplementation(async (...args) => {
				await register(...args);
				if (args[2] === 1) await new Promise<void>((resolve) => (release = resolve));
			});

			const syncing = h.coordinator.sync(7);
			await vi.waitFor(() => expect(release).toBeTypeOf('function'));
			h.committed.forEach((listener) => listener({ tabId: 7, frameId }));
			h.remove(1);
			await flush();
			release();
			await syncing;

			const stored = h.persisted['translation:tabRuns:v1'] as Record<
				string,
				{ participants: { frameId: number }[] }
			>;
			expect(stored['7']!.participants.map((frame) => frame.frameId)).toEqual(
				frameId === 0 ? [] : [0],
			);
		},
	);

	it('preserves a replacement registration while removed-frame cancellation settles', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		const old = await h.add(1, 'Old child.');
		await h.start();
		let release!: () => void;
		h.dependencies.cancelDocument = vi.fn(
			() => new Promise<void>((resolve) => (release = resolve)),
		);

		old.runtime.dispose();
		h.remove(1);
		const syncing = h.coordinator.sync(7);
		await vi.waitFor(() => expect(release).toBeTypeOf('function'));
		const current = await h.add(1, 'New child.');
		await h.coordinator.register(7, 1, current.sessionId);
		h.dependencies.hasAccess = async () => false;
		release();
		await syncing;

		expect((await h.sessions.get(7, 1))?.sessionId).toBe(current.sessionId);
		expect(current.doc.body.textContent).toBe('New child.');
	});

	it.each([true, false])(
		'keeps replacement tab participants when navigation interrupts frame removal (documentIds=%s)',
		async (documentIds) => {
			const h = harness({ documentIds });
			const oldMain = await h.add(0, 'Old main.');
			const oldChild = await h.add(1, 'Old child.');
			await h.start();
			let release!: () => void;
			const cancellation = new Promise<void>((resolve) => (release = resolve));
			const cancelDocument = vi.fn(async (prefix: string) => {
				if (prefix === 'tab:7:frame:1:') await cancellation;
			});
			h.dependencies.cancelDocument = cancelDocument;

			oldChild.runtime.dispose();
			h.remove(1);
			const syncing = h.coordinator.sync(7);
			await vi.waitFor(() => expect(cancelDocument).toHaveBeenCalledWith('tab:7:frame:1:'));
			oldMain.runtime.dispose();
			h.committed.forEach((listener) => listener({ tabId: 7, frameId: 0 }));
			await vi.waitFor(async () => expect(await h.sessions.get(7)).toBeUndefined());
			const main = await h.add(0, 'New main.');
			const child = await h.add(2, 'New child.');
			await h.coordinator.register(7, 0, main.sessionId);
			await h.coordinator.register(7, 2, child.sessionId);
			release();
			await syncing;

			expect((await h.sessions.get(7))?.sessionId).toBe(main.sessionId);
			expect((await h.sessions.get(7, 2))?.sessionId).toBe(child.sessionId);
			const stored = h.persisted['translation:tabRuns:v1'] as Record<
				string,
				{ participants: { frameId: number }[] }
			>;
			expect(stored['7']!.participants.map((frame) => frame.frameId)).toEqual([0, 2]);
		},
	);

	it('reconciles again when a sync arrives after the frame snapshot was taken', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		await h.start();
		const getAllFrames = h.navigation.getAllFrames;
		let release!: () => void;
		vi.mocked(h.navigation.getAllFrames).mockImplementationOnce(async (details) => {
			const snapshot = await getAllFrames(details);
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return snapshot;
		});
		const first = h.coordinator.sync(7);
		await vi.waitFor(() => expect(release).toBeTypeOf('function'));
		const child = await h.add(1, 'Late child.');
		const second = h.coordinator.sync(7);
		release();
		await Promise.all([first, second]);
		await vi.waitFor(() => expect(child.doc.body.textContent).toBe('ES Late child.'));
		expect(h.service.start).toHaveBeenCalledTimes(2);
	});

	it('bounds each sync batch and schedules remaining notifications for later', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		await h.start();
		const readFrames = vi.mocked(h.navigation.getAllFrames).getMockImplementation()!;
		let reads = 0;
		let child: Awaited<ReturnType<typeof h.add>>;
		vi.mocked(h.navigation.getAllFrames).mockImplementation(async (details) => {
			const snapshot = await readFrames(details);
			reads += 1;
			if (reads === 2) child = await h.add(1, 'Delayed child.');
			if (reads <= 2) void h.coordinator.sync(7);
			return snapshot;
		});
		await h.coordinator.sync(7);
		expect(reads).toBe(2);
		await vi.waitFor(() => expect(child.doc.body.textContent).toBe('ES Delayed child.'));
		expect(reads).toBe(3);
		expect(h.service.start).toHaveBeenCalledTimes(2);
	});

	it('discards pending sync work when cancel supersedes an in-flight snapshot', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		await h.start();
		const readFrames = vi.mocked(h.navigation.getAllFrames).getMockImplementation()!;
		let release!: () => void;
		vi.mocked(h.navigation.getAllFrames).mockImplementationOnce(async (details) => {
			const snapshot = await readFrames(details);
			await new Promise<void>((resolve) => {
				release = resolve;
			});
			return snapshot;
		});
		const first = h.coordinator.sync(7);
		await vi.waitFor(() => expect(release).toBeTypeOf('function'));
		const child = await h.add(1, 'Cancelled child.');
		const second = h.coordinator.sync(7);
		const cancel = h.coordinator.finish(7, false);
		await flush();
		release();
		await Promise.all([first, second, cancel]);
		expect(child.doc.body.textContent).toBe('Cancelled child.');
		expect(h.service.start).toHaveBeenCalledTimes(1);
	});

	it.each([true, false])(
		'keeps registration and navigation notifications during sync (documentIds=%s)',
		async (documentIds) => {
			const h = harness({ documentIds });
			await h.add(0, 'Main document.');
			const old = await h.add(1, 'Old child.');
			await h.start();
			await vi.waitFor(() => expect(old.doc.body.textContent).toBe('ES Old child.'));
			const readFrames = vi.mocked(h.navigation.getAllFrames).getMockImplementation()!;
			let release!: () => void;
			vi.mocked(h.navigation.getAllFrames).mockImplementationOnce(async (details) => {
				const snapshot = await readFrames(details);
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return snapshot;
			});
			const syncing = h.coordinator.sync(7);
			await vi.waitFor(() => expect(release).toBeTypeOf('function'));
			old.runtime.dispose();
			h.committed.forEach((listener) => listener({ tabId: 7, frameId: 1 }));
			await vi.waitFor(async () => expect(await h.sessions.get(7, 1)).toBeUndefined());
			const child = await h.add(1, 'Replacement child.');
			await h.coordinator.register(7, 1, child.sessionId);
			h.completed.forEach((listener) => listener({ tabId: 7, frameId: 1 }));
			release();
			await syncing;
			await vi.waitFor(() => expect(child.doc.body.textContent).toBe('ES Replacement child.'));
			expect(h.service.start).toHaveBeenCalledTimes(3);
		},
	);

	it.each([true, false])(
		'persists child navigation before restart and translates its replacement (documentIds=%s)',
		async (documentIds) => {
			const h = harness({ documentIds });
			await h.add(0, 'Main document.');
			const old = await h.add(1, 'Old document.');
			await h.start();
			await vi.waitFor(() => expect(old.doc.body.textContent).toBe('ES Old document.'));
			old.runtime.dispose();
			h.committed.forEach((listener) => listener({ tabId: 7, frameId: 1 }));
			await vi.waitFor(() => {
				const stored = h.persisted['translation:tabRuns:v1'] as Record<
					string,
					{ participants: { frameId: number }[] }
				>;
				expect(stored['7']!.participants.map((frame) => frame.frameId)).toEqual([0]);
			});
			await vi.waitFor(async () => expect(await h.sessions.get(7, 1)).toBeUndefined());
			h.restart();
			const current = await h.add(1, 'New document.');
			await h.coordinator.register(7, 1, current.sessionId);
			await h.coordinator.sync(7);
			await vi.waitFor(() => expect(current.doc.body.textContent).toBe('ES New document.'));
			await h.coordinator.sync(7);
			expect(h.service.start).toHaveBeenCalledTimes(3);
		},
	);

	it('requires explicit retry for an unproven runtime replacement without document identity', async () => {
		const h = harness({ documentIds: false });
		await h.add(0, 'Main document.');
		const old = await h.add(1, 'Old document.');
		await h.start();
		await vi.waitFor(() => expect(old.doc.body.textContent).toBe('ES Old document.'));
		old.runtime.dispose();
		const current = await h.add(1, 'Unknown runtime.');
		h.restart();
		await h.coordinator.register(7, 1, current.sessionId);
		expect((await h.coordinator.state(7))?.state).toBe('partially_translated');
		expect(current.doc.body.textContent).toBe('Unknown runtime.');
		expect(h.service.start).toHaveBeenCalledTimes(2);
		await h.start();
		await vi.waitFor(() => expect(current.doc.body.textContent).toBe('ES Unknown runtime.'));
	});

	it('adopts the main runtime when its initial hello races an internal start', async () => {
		const h = harness();
		const main = await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		await h.sessions.clearTab(7);
		const send = h.dependencies.sendMessage!;
		let registered = false;
		h.dependencies.sendMessage = async (tabId, message, target) => {
			if (target.frameId === 1 && !registered) {
				registered = true;
				await h.coordinator.register(7, 0, main.sessionId);
			}
			return send(tabId, message, target);
		};
		const generation = await h.coordinator.reserve(7);
		await h.coordinator.start(
			7,
			{ tabId: 7, sourceLanguage: 'en', targetLanguage: 'es' },
			generation,
		);
		await vi.waitFor(() => expect(child.doc.body.textContent).toBe('ES Child document.'));
		expect((await h.coordinator.state(7))?.counts.applied).toBe(2);
	});

	it('keeps other documents progressing when one document has thousands of segments', async () => {
		const h = harness();
		const main = await h.add(0, 'Main document.');
		const large = await h.add(1, 'Large document.');
		large.doc.body.replaceChildren(
			...Array.from({ length: 1200 }, (_, index) => {
				const p = large.doc.createElement('p');
				p.textContent = `Paragraph ${index}.`;
				return p;
			}),
		);
		const sibling = await h.add(2, 'Small sibling.');
		await h.start();
		for (let turn = 0; turn < 30; turn++) {
			await flush();
			if (large.runtime.snapshot().state === 'translated') break;
		}
		expect(main.doc.body.textContent).toContain('ES Main document.');
		expect(sibling.doc.body.textContent).toBe('ES Small sibling.');
		expect(large.runtime.snapshot().counts.applied).toBe(1200);
		expect(h.peak).toBeLessThanOrEqual(4);
	});

	it('uses session checks when document targeting is unavailable', async () => {
		const h = harness();
		h.dependencies.canAddressDocument = false;
		h.restart();
		await h.add(0, 'Main document.');
		const old = await h.add(1, 'Old document.');
		await h.start();
		await flush();
		h.remove(1);
		await h.coordinator.sync(7);
		const current = await h.add(1, 'New document.');
		await h.coordinator.sync(7);
		await flush();
		await expect(h.coordinator.register(7, 1, old.sessionId)).rejects.toMatchObject({
			code: 'STALE_DOCUMENT_SESSION',
		});
		expect(current.doc.body.textContent).toBe('ES New document.');
	});

	it('invalidates a tab run on main-document navigation and does not join new children', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		await h.start();
		h.committed.forEach((listener) => listener({ tabId: 7, frameId: 0 }));
		await flush();
		const child = await h.add(2, 'New page child.');
		await h.coordinator.sync(7);
		expect(child.doc.body.textContent).toBe('New page child.');
	});

	it('allows restoration retry when one participant becomes temporarily unreachable', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		await h.start();
		await flush();
		const send = h.dependencies.sendMessage!;
		h.dependencies.sendMessage = (tabId, message, target) =>
			target.frameId === 1
				? Promise.reject(new Error('Frame temporarily unavailable'))
				: send(tabId, message, target);
		expect(await h.coordinator.finish(7, true)).toBe(false);
		expect(child.doc.body.textContent).toBe('ES Child document.');
		h.dependencies.sendMessage = send;
		expect(await h.coordinator.finish(7, true)).toBe(true);
		expect(child.doc.body.textContent).toBe('Child document.');
	});

	it('restores surviving BFCache children even when their hello precedes the main document', async () => {
		const h = harness();
		const main = await h.add(0, 'Main document.');
		const child = await h.add(1, 'Child document.');
		await h.start();
		await vi.waitFor(() => expect(child.doc.body.textContent).toBe('ES Child document.'));
		main.runtime.cancel();
		child.runtime.cancel();
		h.committed.forEach((listener) => listener({ tabId: 7, frameId: 0 }));
		await flush();
		await h.coordinator.register(7, 1, child.sessionId);
		await h.coordinator.register(7, 0, main.sessionId);
		expect(await h.coordinator.finish(7, true)).toBe(true);
		expect(child.doc.body.textContent).toBe('Child document.');
	});

	it('does not reactivate an invalidated start while its access check is pending', async () => {
		const h = harness();
		await h.add(0, 'Main document.');
		let allow!: (value: boolean) => void;
		h.dependencies.hasAccess = () =>
			new Promise<boolean>((resolve) => {
				allow = resolve;
			});
		const starting = h.start();
		const rejected = expect(starting).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
		await vi.waitFor(() => expect(allow).toBeTypeOf('function'));
		const cancelling = h.coordinator.finish(7, false);
		await flush();
		allow(true);
		await rejected;
		await cancelling;
		expect(h.service.start).not.toHaveBeenCalled();
	});
});
