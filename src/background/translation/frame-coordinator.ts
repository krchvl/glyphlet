import type {
	PageStateSnapshot,
	TranslationStartPagePayload,
	TranslationStartPayload,
} from '@/shared/messaging';
import { createProtocolError } from '@/shared/messaging';
import { createTabTransport } from '@/shared/transport';
import type { TabsMessageSender, RequestContext } from '@/shared/transport';
import type { ContentScriptInjector } from '../inject-content-scripts';
import type { DocumentSessionRegistry, SessionStorageArea } from '../ui/document-session-registry';

export type BrowserFrame = {
	frameId: number;
	parentFrameId: number;
	url: string;
	documentId?: string;
	errorOccurred?: boolean;
};

export type FrameNavigation = {
	tabId: number;
	frameId: number;
	documentId?: string;
};

export type FrameNavigationApi = {
	getAllFrames: (details: { tabId: number }) => Promise<BrowserFrame[] | null>;
	onCommitted: {
		addListener: (listener: (event: FrameNavigation) => void) => void;
		removeListener: (listener: (event: FrameNavigation) => void) => void;
	};
	onCompleted: {
		addListener: (listener: (event: FrameNavigation) => void) => void;
		removeListener: (listener: (event: FrameNavigation) => void) => void;
	};
};

type Participant = BrowserFrame & {
	sessionId: string;
	startedGeneration: number;
	snapshot?: PageStateSnapshot;
	failed?: boolean;
	requiresRetry?: boolean;
};

type TabRun = {
	generation: number;
	active: boolean;
	topSessionId?: string;
	sourceLanguage?: string;
	targetLanguage?: string;
	dictionaryFingerprint?: string;
	frames: Map<number, Participant>;
	tail: Promise<unknown>;
};

type StoredRun = Pick<
	TabRun,
	| 'generation'
	| 'active'
	| 'topSessionId'
	| 'sourceLanguage'
	| 'targetLanguage'
	| 'dictionaryFingerprint'
> & {
	participants: Pick<
		Participant,
		'frameId' | 'parentFrameId' | 'documentId' | 'sessionId' | 'startedGeneration' | 'requiresRetry'
	>[];
};

const STORAGE_KEY = 'translation:tabRuns:v1';

export function createFrameCoordinator(deps: {
	navigation: FrameNavigationApi;
	sessions: DocumentSessionRegistry;
	inject: ContentScriptInjector;
	sendMessage?: TabsMessageSender;
	storage?: SessionStorageArea;
	canAddressDocument?: boolean | Promise<boolean>;
	hasAccess: () => Promise<boolean>;
	cancelDocument?: (prefix: string) => Promise<void>;
}) {
	const runs = new Map<number, TabRun>();
	let writes: Promise<unknown> = Promise.resolve();
	let destroyed = false;
	const syncing = new Map<number, { pending: boolean; task: Promise<void> }>();
	const scheduledSyncs = new Map<number, ReturnType<typeof setTimeout>>();
	const documentEpochs = new Map<string, number>();
	let canAddressDocument = false;

	const ready = (async () => {
		canAddressDocument =
			(await Promise.resolve(deps.canAddressDocument).catch(() => false)) ?? false;

		try {
			const data = (await deps.storage?.get(STORAGE_KEY))?.[STORAGE_KEY];

			if (!data || typeof data !== 'object') return;

			for (const [key, raw] of Object.entries(data)) {
				if (!raw || typeof raw !== 'object') continue;

				const value = raw as Partial<StoredRun>;
				const tabId = Number(key);

				if (
					!Number.isSafeInteger(tabId) ||
					tabId < 0 ||
					!Number.isSafeInteger(value.generation) ||
					(value.generation ?? -1) < 0
				)
					continue;

				runs.set(tabId, {
					generation: value.generation!,
					active: value.active === true,
					topSessionId: typeof value.topSessionId === 'string' ? value.topSessionId : undefined,
					sourceLanguage:
						typeof value.sourceLanguage === 'string' ? value.sourceLanguage : undefined,
					targetLanguage:
						typeof value.targetLanguage === 'string' ? value.targetLanguage : undefined,
					dictionaryFingerprint:
						typeof value.dictionaryFingerprint === 'string'
							? value.dictionaryFingerprint
							: undefined,
					frames: new Map(
						(Array.isArray(value.participants) ? value.participants : [])
							.filter(
								(frame) =>
									frame &&
									Number.isSafeInteger(frame.frameId) &&
									frame.frameId >= 0 &&
									typeof frame.sessionId === 'string' &&
									Number.isSafeInteger(frame.startedGeneration),
							)
							.map((frame) => [frame.frameId, { ...frame, url: '' }]),
					),
					tail: Promise.resolve(),
				});
			}
		} catch {
			runs.clear();
		}
	})();

	function persist(): Promise<unknown> {
		const data: Record<string, StoredRun> = {};

		for (const [id, run] of runs) {
			const {
				generation,
				active,
				topSessionId,
				sourceLanguage,
				targetLanguage,
				dictionaryFingerprint,
			} = run;
			data[id] = {
				generation,
				active,
				topSessionId,
				sourceLanguage,
				targetLanguage,
				dictionaryFingerprint,
				participants: [...run.frames.values()].map(
					({
						frameId,
						parentFrameId,
						documentId,
						sessionId,
						startedGeneration,
						requiresRetry,
					}) => ({
						frameId,
						parentFrameId,
						documentId,
						sessionId,
						startedGeneration,
						requiresRetry,
					}),
				),
			};
		}

		writes = writes.then(() => deps.storage?.set({ [STORAGE_KEY]: data })).catch(() => undefined);
		return writes;
	}

	function runFor(tabId: number): TabRun {
		let run = runs.get(tabId);

		if (!run) {
			run = { generation: 0, active: false, frames: new Map(), tail: Promise.resolve() };
			runs.set(tabId, run);
		}

		return run;
	}

	function serialize<T>(run: TabRun, action: () => Promise<T>): Promise<T> {
		const result = run.tail.then(action, action);
		run.tail = result.catch(() => undefined);
		return result;
	}

	function target(tabId: number, frame: BrowserFrame) {
		return {
			tabId,
			frameId: frame.frameId,
			...(canAddressDocument && frame.documentId ? { documentId: frame.documentId } : {}),
		};
	}

	async function query(tabId: number, frame: BrowserFrame, sessionId?: string) {
		const transport = createTabTransport(target(tabId, frame), { sendMessage: deps.sendMessage });

		try {
			return await transport.send(
				'translation.stateQuery',
				{ tabId, frameId: frame.frameId, sessionId },
				{ timeoutMs: 3000 },
			);
		} finally {
			transport.destroy();
		}
	}

	async function command(
		tabId: number,
		frame: Participant,
		run: TabRun,
		generation: number,
		type: 'translation.startPage' | 'translation.stopPage' | 'translation.restore',
	) {
		if (destroyed || generation !== run.generation) throw stale();

		const registered = await deps.sessions.get(tabId, frame.frameId);

		if (
			registered?.sessionId !== frame.sessionId ||
			(frame.documentId && registered.documentId && registered.documentId !== frame.documentId)
		)
			throw stale();

		if (generation !== run.generation) throw stale();

		const transport = createTabTransport(target(tabId, frame), { sendMessage: deps.sendMessage });
		const base = {
			tabId,
			frameId: frame.frameId,
			sessionId: frame.sessionId,
			translationGeneration: generation,
		};

		try {
			if (type === 'translation.startPage') {
				const result = await transport.send(type, {
					...base,
					sourceLanguage: run.sourceLanguage!,
					targetLanguage: run.targetLanguage!,
					dictionaryFingerprint: run.dictionaryFingerprint,
				});

				if (generation === run.generation && run.frames.get(frame.frameId) === frame) {
					frame.snapshot = result.state;
					frame.startedGeneration = generation;
					frame.failed = false;
					frame.requiresRetry = false;
				}

				return true;
			}

			if (type === 'translation.stopPage') return (await transport.send(type, base)).stopped;

			return (await transport.send(type, base)).restored;
		} finally {
			transport.destroy();
		}
	}

	async function reconcile(
		tabId: number,
		run: TabRun,
		generation: number,
		discover: boolean,
		retry: boolean = false,
	): Promise<void> {
		const frames = await deps.navigation.getAllFrames({ tabId });

		if (generation !== run.generation || destroyed) return;

		if (frames === null) {
			run.active = false;
			run.frames.clear();
			await persist();
			return;
		}

		const live = new Map((frames ?? []).map((frame) => [frame.frameId, frame]));

		for (const [id, participant] of run.frames) {
			if (generation !== run.generation || destroyed) return;

			const actual = live.get(id);

			if (
				!actual ||
				(actual.documentId &&
					participant.documentId &&
					actual.documentId !== participant.documentId)
			) {
				run.frames.delete(id);
				await Promise.all([
					deps.sessions.clearFrame(tabId, id),
					persist(),
					deps.cancelDocument?.(`tab:${tabId}:frame:${id}:`),
				]);
			}
		}

		for (const frame of frames ?? []) {
			if (generation !== run.generation || destroyed) return;

			const existing = run.frames.get(frame.frameId);
			const epoch = documentEpochs.get(`${tabId}:${frame.frameId}`) ?? 0;

			if (!existing && !discover) continue;

			try {
				let result;

				try {
					result = await query(tabId, frame, existing?.sessionId);
				} catch (error) {
					if (
						!discover ||
						frame.errorOccurred ||
						!/^(https?:|about:blank|about:srcdoc)/.test(frame.url)
					)
						throw error;

					result = existing ? await query(tabId, frame).catch(() => undefined) : undefined;
					if (!result) {
						await deps.inject(tabId, target(tabId, frame));
						result = await query(tabId, frame);
					}
				}

				if (generation !== run.generation || destroyed) return;

				if (epoch !== (documentEpochs.get(`${tabId}:${frame.frameId}`) ?? 0)) continue;

				const sessionId =
					result.sessionId ??
					existing?.sessionId ??
					(await deps.sessions.get(tabId, frame.frameId))?.sessionId;

				if (!sessionId) continue;

				if (frame.frameId === 0 && run.topSessionId && run.topSessionId !== sessionId) {
					run.active = false;
					run.generation += 1;
					run.frames.clear();
					await persist();
					return;
				}
				if (frame.frameId === 0) run.topSessionId = sessionId;

				await deps.sessions.register(
					tabId,
					{ sessionId, documentId: frame.documentId },
					frame.frameId,
				);

				if (generation !== run.generation || destroyed) return;
				if (epoch !== (documentEpochs.get(`${tabId}:${frame.frameId}`) ?? 0)) continue;

				const participant: Participant =
					existing?.sessionId === sessionId
						? existing
						: { ...frame, sessionId, startedGeneration: result.translationGeneration ?? 0 };
				participant.snapshot = result.state;
				if (retry) participant.requiresRetry = false;
				if (!retry && existing && existing.sessionId !== sessionId) {
					participant.requiresRetry = true;
				}

				participant.failed = participant.requiresRetry === true;

				run.frames.set(frame.frameId, participant);

				if (
					run.active &&
					discover &&
					!participant.requiresRetry &&
					participant.startedGeneration !== generation &&
					run.sourceLanguage &&
					run.targetLanguage
				) {
					await command(tabId, participant, run, generation, 'translation.startPage');
				}
			} catch {
				const participant = run.frames.get(frame.frameId);
				if (participant && generation === run.generation) participant.failed = true;
			}
		}
		await persist();
	}

	async function reserve(tabId: number): Promise<number> {
		await ready;
		const run = runFor(tabId);
		run.generation += 1;
		run.active = false;
		const generation = run.generation;
		await persist();
		await deps.cancelDocument?.(`tab:${tabId}:`);
		await serialize(run, async () => {
			if (generation !== run.generation) return;

			await Promise.allSettled(
				[...run.frames.values()].map((frame) =>
					command(tabId, frame, run, generation, 'translation.stopPage'),
				),
			);
		});
		return generation;
	}

	async function start(
		tabId: number,
		payload: TranslationStartPagePayload,
		generation: number,
	): Promise<PageStateSnapshot> {
		await ready;
		const run = runFor(tabId);

		return serialize(run, async () => {
			if (generation !== run.generation) throw stale();
			if (!(await deps.hasAccess()))
				throw createProtocolError('RESOURCE_UNAVAILABLE', 'Page access is not granted.');
			if (generation !== run.generation) throw stale();

			run.sourceLanguage = payload.sourceLanguage;
			run.targetLanguage = payload.targetLanguage;
			run.dictionaryFingerprint = payload.dictionaryFingerprint;
			run.topSessionId = payload.sessionId ?? (await deps.sessions.get(tabId))?.sessionId;
			run.active = true;
			await persist();
			await reconcile(tabId, run, generation, true, true);

			if (generation !== run.generation) throw stale();

			return aggregate(run);
		});
	}

	async function sync(tabId: number): Promise<void> {
		await ready;

		const current = syncing.get(tabId);
		if (current) {
			current.pending = true;
			return current.task;
		}

		clearTimeout(scheduledSyncs.get(tabId));
		scheduledSyncs.delete(tabId);

		const run = runs.get(tabId);

		if (!run?.active || destroyed) return;

		const entry = { pending: false, task: Promise.resolve() };
		entry.task = (async () => {
			for (let pass = 0; pass < 2; pass += 1) {
				entry.pending = false;
				await serialize(run, async () => {
					const generation = run.generation;
					if (!run.active || destroyed || runs.get(tabId) !== run || !(await deps.hasAccess()))
						return;
					if (generation !== run.generation) return;

					await reconcile(tabId, run, generation, true);
				});
				if (!entry.pending || !run.active || destroyed || runs.get(tabId) !== run) break;
			}
		})().finally(() => {
			syncing.delete(tabId);
			if (entry.pending && run.active && !destroyed && runs.get(tabId) === run) {
				scheduledSyncs.set(
					tabId,
					setTimeout(() => {
						scheduledSyncs.delete(tabId);
						void sync(tabId).catch(() => undefined);
					}, 50),
				);
			}
		});
		syncing.set(tabId, entry);
		return entry.task;
	}

	async function state(tabId: number): Promise<PageStateSnapshot | null> {
		await ready;
		const run = runs.get(tabId);

		if (!run) return null;

		return serialize(run, async () => {
			await reconcile(tabId, run, run.generation, run.active && (await deps.hasAccess()));
			return aggregate(run);
		});
	}

	async function finish(tabId: number, restore: boolean): Promise<boolean> {
		const generation = await reserve(tabId);
		const run = runFor(tabId);

		return serialize(run, async () => {
			if (generation !== run.generation) return false;

			await reconcile(tabId, run, generation, restore && (await deps.hasAccess()));
			const participants = [...run.frames.values()];
			const results = await Promise.allSettled(
				participants.map(async (frame) => {
					const ok = await command(
						tabId,
						frame,
						run,
						generation,
						restore ? 'translation.restore' : 'translation.stopPage',
					);
					frame.snapshot = (await query(tabId, frame, frame.sessionId)).state;
					return ok;
				}),
			);

			await reconcile(tabId, run, generation, false);
			return (
				generation === run.generation &&
				results.every((result, index) => {
					const frame = participants[index]!;
					return (
						run.frames.get(frame.frameId) !== frame ||
						(result.status === 'fulfilled' && result.value)
					);
				})
			);
		});
	}

	function committed(event: FrameNavigation): void {
		documentEpochs.set(
			`${event.tabId}:${event.frameId}`,
			(documentEpochs.get(`${event.tabId}:${event.frameId}`) ?? 0) + 1,
		);
		void ready
			.then(async () => {
				const run = runs.get(event.tabId);

				if (!run) return;

				// A history navigation commits the document it already has; its runtime
				// keeps the same session and never registers again.
				const registered = await deps.sessions.get(event.tabId, event.frameId);

				if (event.documentId !== undefined && registered?.documentId === event.documentId) {
					return;
				}

				if (event.frameId === 0) {
					run.generation += 1;
					run.active = false;
					run.topSessionId = undefined;
					run.frames.clear();
					await Promise.all([
						deps.sessions.clearTab(event.tabId),
						persist(),
						deps.cancelDocument?.(`tab:${event.tabId}:`),
					]);
				} else {
					run.frames.delete(event.frameId);
					await Promise.all([
						deps.sessions.clearFrame(event.tabId, event.frameId),
						persist(),
						deps.cancelDocument?.(`tab:${event.tabId}:frame:${event.frameId}:`),
					]);
				}
			})
			.catch(() => undefined);
	}

	function completed(event: FrameNavigation): void {
		void sync(event.tabId).catch(() => undefined);
	}

	deps.navigation.onCommitted.addListener(committed);
	deps.navigation.onCompleted.addListener(completed);
	void ready.then(() => Promise.allSettled([...runs.keys()].map(sync)));

	return {
		async register(tabId: number, frameId: number, sessionId: string, documentId?: string) {
			await ready;
			if (destroyed) throw stale();

			const run = runFor(tabId);
			const epoch = documentEpochs.get(`${tabId}:${frameId}`) ?? 0;
			const frame = (await deps.navigation.getAllFrames({ tabId }))?.find(
				(candidate) => candidate.frameId === frameId,
			);
			if (!frame || (frame.documentId && documentId && frame.documentId !== documentId))
				throw stale();

			const result = await query(tabId, frame);
			if (
				destroyed ||
				runs.get(tabId) !== run ||
				result.sessionId !== sessionId ||
				epoch !== (documentEpochs.get(`${tabId}:${frameId}`) ?? 0)
			)
				throw stale();

			await deps.sessions.register(
				tabId,
				{ sessionId, documentId: frame.documentId ?? documentId },
				frameId,
			);

			if (
				destroyed ||
				runs.get(tabId) !== run ||
				epoch !== (documentEpochs.get(`${tabId}:${frameId}`) ?? 0)
			)
				throw stale();

			if (frameId === 0 && run.topSessionId !== sessionId) {
				if (run.topSessionId !== undefined) {
					run.active = false;
					run.frames.clear();
				}
				run.generation =
					Math.max(run.generation, result.translationGeneration ?? 0) +
					(run.topSessionId === undefined ? 0 : 1);
				run.topSessionId = sessionId;
			}

			if (!run.frames.has(frameId) && !run.active) {
				run.frames.set(frameId, {
					...frame,
					sessionId,
					startedGeneration: result.translationGeneration ?? 0,
					snapshot: result.state,
				});
			}

			await persist();
			void sync(tabId).catch(() => undefined);
		},
		async teardown(tabId: number) {
			await finish(tabId, true);
			const run = runs.get(tabId);
			if (!run) return;
			const generation = run.generation;

			await serialize(run, () =>
				Promise.allSettled(
					[...run.frames.values()]
						.filter((frame) => frame.frameId !== 0)
						.map(async (frame) => {
							const transport = createTabTransport(target(tabId, frame), {
								sendMessage: deps.sendMessage,
							});
							try {
								if (generation !== run.generation) return;
								await transport.send('ui.page.teardown', {
									tabId,
									frameId: frame.frameId,
									sessionId: frame.sessionId,
									translationGeneration: generation,
								});
							} finally {
								transport.destroy();
							}
						}),
				),
			);
		},
		async authorize(payload: TranslationStartPayload, context: RequestContext) {
			await ready;
			const sender = context.sender;
			const run = sender?.tabId === undefined ? undefined : runs.get(sender.tabId);
			const frame = run?.frames.get(sender?.frameId ?? 0);

			if (
				sender?.extensionId !== browser.runtime.id ||
				sender.frameId === undefined ||
				!run?.active ||
				!frame ||
				!payload.sessionId ||
				frame.sessionId !== payload.sessionId ||
				payload.translationGeneration !== run.generation ||
				(sender?.documentId && frame.documentId && sender.documentId !== frame.documentId)
			)
				throw stale();
		},
		reserve,
		start,
		sync,
		state,
		finish,
		async clear(tabId: number) {
			await ready;
			clearTimeout(scheduledSyncs.get(tabId));
			scheduledSyncs.delete(tabId);
			const run = runs.get(tabId);

			if (run) {
				run.active = false;
				run.generation += 1;
			}
			runs.delete(tabId);
			for (const key of documentEpochs.keys()) {
				if (key.startsWith(`${tabId}:`)) documentEpochs.delete(key);
			}
			await Promise.all([persist(), deps.cancelDocument?.(`tab:${tabId}:`)]);
		},
		destroy() {
			destroyed = true;
			for (const timer of scheduledSyncs.values()) clearTimeout(timer);
			scheduledSyncs.clear();
			deps.navigation.onCommitted.removeListener(committed);
			deps.navigation.onCompleted.removeListener(completed);
		},
	};
}

export type FrameCoordinator = ReturnType<typeof createFrameCoordinator>;

function stale() {
	return createProtocolError('STALE_DOCUMENT_SESSION', 'The page operation was superseded.', {
		retryable: false,
	});
}

function aggregate(run: TabRun): PageStateSnapshot {
	const participants = [...run.frames.values()];
	const snapshots = participants.flatMap((frame) => (frame.snapshot ? [frame.snapshot] : []));
	const counts = { applied: 0, failed: 0, skipped: 0, deferred: 0 };
	let completed = 0;
	let total = 0;

	for (const snapshot of snapshots) {
		for (const key of Object.keys(counts) as (keyof typeof counts)[])
			counts[key] += snapshot.counts[key];
		completed += snapshot.progress?.completed ?? 0;
		total += snapshot.progress?.total ?? 0;
	}

	const failed =
		(run.active && participants.length === 0) ||
		participants.some((frame) => frame.failed || frame.snapshot?.state === 'error');
	const hasAppliedContent = snapshots.some((snapshot) => snapshot.hasAppliedContent);
	const busy = snapshots.some(
		(snapshot) => snapshot.state === 'translating' || snapshot.state === 'detecting',
	);
	const partial = failed || snapshots.some((snapshot) => snapshot.state === 'partially_translated');
	let state: PageStateSnapshot['state'] = 'idle';

	if (busy) {
		state = 'translating';
	} else if (failed && !hasAppliedContent) {
		state = 'error';
	} else if (partial) {
		state = 'partially_translated';
	} else if (hasAppliedContent || run.active) {
		state = 'translated';
	}

	return {
		state,
		sourceLanguage: run.sourceLanguage ?? null,
		targetLanguage: run.targetLanguage ?? null,
		counts,
		...(total > 0
			? {
					progress: {
						completed,
						total,
						percentage: Math.min(100, Math.round((completed / total) * 100)),
					},
				}
			: {}),
		hasAppliedContent,
		hasRestorationConflicts: snapshots.some((snapshot) => snapshot.hasRestorationConflicts),
		error:
			snapshots.find((snapshot) => snapshot.error)?.error ??
			(failed ? { code: 'TRANSPORT_ERROR' } : null),
	};
}
