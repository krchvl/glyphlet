import { isProtocolError } from '@/shared/messaging/protocol';
import { createProtocolError } from '@/shared/messaging/protocol';
import type { ProtocolError } from '@/shared/messaging/protocol';
import type {
	EngineCancelTranslationPayload,
	EngineCancelTranslationResult,
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineLoadModelPayload,
	EngineLoadModelResult,
	EngineStatus,
	EngineStatusChangedEvent,
	EngineStatusResult,
	EngineUnloadModelPayload,
	EngineUnloadModelResult,
} from '@/shared/messaging/messages';
import type { WorkerTranslatePayload, WorkerTranslateResult } from '@/engine/protocol';
import type { EngineHost } from './engine-host';

// One engine worker owns a 234 MB WASM heap, so the pool stays small: the second instance gives ~1.9x
// engine throughput and costs one more heap reservation (docs/benchmarks/engine-pool-spike.md).
export const ENGINE_HOST_POOL_MAX_SIZE = 2;

// The reservation is not shared, so an idle extra worker is released instead of being kept for the next request.
export const ENGINE_HOST_POOL_IDLE_RELEASE_MS = 60_000;

export type EngineHostPoolOptions = {
	createHost: () => EngineHost;
	maxSize?: number;
	idleReleaseMs?: number;
};

type PoolMember = {
	host: EngineHost;
	inFlight: number;
	releaseTimer: ReturnType<typeof setTimeout> | null;
	stopListening: () => void;
};

type Settled<T> = { ok: true; value: T } | { ok: false; error: ProtocolError };

export function createEngineHostPool(options: EngineHostPoolOptions): EngineHost {
	const maxSize = Math.max(1, options.maxSize ?? ENGINE_HOST_POOL_MAX_SIZE);
	const idleReleaseMs = Math.max(0, options.idleReleaseMs ?? ENGINE_HOST_POOL_IDLE_RELEASE_MS);

	const members: PoolMember[] = [];
	const loadedRegistry = new Map<string, EngineLoadModelPayload>();
	const statusListeners = new Set<(event: EngineStatusChangedEvent) => void>();

	let joinableInitialize: Promise<EngineInitializeResult> | null = null;
	let growth: Promise<void> | null = null;
	let queueTail: Promise<void> = Promise.resolve();
	let initializing = false;
	let destroyed = false;
	let lastStatus: EngineStatus | null = null;

	function initialize(): Promise<EngineInitializeResult> {
		if (destroyed) {
			return Promise.reject(createDisposedError());
		}

		if (joinableInitialize) {
			return joinableInitialize;
		}

		const operation = enqueueOperation(() => runInitialize());
		joinableInitialize = operation;

		const clear = () => {
			if (joinableInitialize === operation) {
				joinableInitialize = null;
			}
		};

		void operation.then(clear, clear);

		return operation;
	}

	async function runInitialize(): Promise<EngineInitializeResult> {
		if (members.length > 0 && aggregateStatus() === 'ready') {
			return { initialized: true, loadedModelIds: aggregateLoadedModelIds() };
		}

		initializing = true;
		notifyStatusListeners();

		await stopMembers({ reason: 'reconfiguration' });

		const member = addMember();

		try {
			await member.host.initialize();
		} catch (error) {
			removeMember(member);
			initializing = false;
			notifyStatusListeners();

			throw error;
		}

		initializing = false;
		notifyStatusListeners();

		return { initialized: true, loadedModelIds: aggregateLoadedModelIds() };
	}

	function dispose(payload: EngineDisposePayload): Promise<EngineDisposeResult> {
		if (destroyed) {
			return Promise.reject(createDisposedError());
		}

		joinableInitialize = null;

		return enqueueOperation(async () => {
			loadedRegistry.clear();
			initializing = false;

			await stopMembers(payload);

			return { disposed: true };
		});
	}

	function destroy(): Promise<void> {
		if (destroyed) {
			return queueTail;
		}

		destroyed = true;
		joinableInitialize = null;
		loadedRegistry.clear();
		statusListeners.clear();
		initializing = false;

		const operation = queueTail.then(async () => {
			await stopMembers({ reason: 'shutdown' });

			lastStatus = 'uninitialized';
		});

		queueTail = operation.then(
			() => undefined,
			() => undefined,
		);

		return operation;
	}

	async function loadModel(payload: EngineLoadModelPayload): Promise<EngineLoadModelResult> {
		requireNotDestroyed();
		requireMembers();

		loadedRegistry.set(payload.modelId, payload);

		const results = await broadcast(
			(member) => member.host.loadModel(payload),
			'MODEL_LOAD_FAILED',
		);
		const values = unwrapResults(results);

		return { modelId: payload.modelId, reused: values.every((value) => value.reused) };
	}

	async function unloadModel(payload: EngineUnloadModelPayload): Promise<EngineUnloadModelResult> {
		requireNotDestroyed();
		requireMembers();

		loadedRegistry.delete(payload.modelId);

		const results = await broadcast(
			(member) => member.host.unloadModel(payload),
			'ENGINE_NOT_READY',
		);
		const values = unwrapResults(results);

		return { unloaded: values.some((value) => value.unloaded) };
	}

	async function translate(
		payload: WorkerTranslatePayload,
		translateOptions?: { requestId?: string },
	): Promise<WorkerTranslateResult> {
		requireNotDestroyed();

		const member = await selectMember(payload);

		try {
			return await member.host.translate(payload, translateOptions);
		} finally {
			release(member);
		}
	}

	async function cancelTranslation(
		payload: EngineCancelTranslationPayload,
	): Promise<EngineCancelTranslationResult> {
		requireNotDestroyed();

		const results = await broadcast(
			(member) => member.host.cancelTranslation(payload),
			'ENGINE_NOT_READY',
		);
		const values = unwrapResults(results, { tolerateFailures: true });

		// The request lives on one instance and the others answer "not mine", so their answers say nothing
		// about this one: a cancel that reached no instance is reported as not cancelled.
		return { cancelled: values.some((value) => value.cancelled) };
	}

	function getStatus(): EngineStatusResult {
		return { status: aggregateStatus(), loadedModelIds: aggregateLoadedModelIds() };
	}

	function onStatusChanged(listener: (event: EngineStatusChangedEvent) => void): () => void {
		statusListeners.add(listener);

		return () => {
			statusListeners.delete(listener);
		};
	}

	function addMember(): PoolMember {
		const host = options.createHost();

		const member: PoolMember = {
			host,
			inFlight: 0,
			releaseTimer: null,
			stopListening: () => undefined,
		};

		member.stopListening = host.onStatusChanged(() => {
			notifyStatusListeners();
		});

		members.push(member);
		notifyStatusListeners();

		return member;
	}

	function removeMember(member: PoolMember): void {
		const index = members.indexOf(member);

		if (index !== -1) {
			members.splice(index, 1);
		}

		clearReleaseTimer(member);
		member.stopListening();
		notifyStatusListeners();
	}

	async function stopMembers(payload: EngineDisposePayload): Promise<void> {
		const stopped = [...members];

		members.length = 0;

		for (const member of stopped) {
			clearReleaseTimer(member);
			member.stopListening();
		}

		await Promise.all(
			stopped.map(async (member) => {
				try {
					await member.host.dispose(payload);
				} catch {
					// A worker that refuses to dispose is already dropped from the pool, so nothing can be
					// dispatched to it again; the host terminates it through its own failure path.
				}
			}),
		);

		notifyStatusListeners();
	}

	function requireMembers(): void {
		if (members.length === 0) {
			throw createProtocolError('ENGINE_NOT_READY', 'The engine pool is not initialized.', {
				retryable: true,
			});
		}
	}

	function requireNotDestroyed(): void {
		if (destroyed) {
			throw createDisposedError();
		}
	}

	async function selectMember(payload: WorkerTranslatePayload): Promise<PoolMember> {
		requireMembers();

		const idleMember = findIdleCapable(payload);

		if (idleMember) {
			return claim(idleMember);
		}

		const busyMember = findLeastBusyCapable(payload);

		if (!busyMember) {
			// No instance can serve the request: dispatch anyway so the engine reports the same error a
			// single host would report for a model it never loaded.
			return claim(findLeastBusyReady() ?? members[0]!);
		}

		if (members.length >= maxSize || growth !== null) {
			return claim(busyMember);
		}

		await grow();

		return claim(findIdleCapable(payload) ?? busyMember);
	}

	// The reservation happens inside the selection so that a request waiting on a growth promise cannot be
	// handed an instance that another request already took.
	function claim(member: PoolMember): PoolMember {
		member.inFlight += 1;
		clearReleaseTimer(member);

		return member;
	}

	function findIdleCapable(payload: WorkerTranslatePayload): PoolMember | null {
		for (const member of members) {
			if (isReady(member) && member.inFlight === 0 && serves(member, payload)) {
				return member;
			}
		}

		return null;
	}

	function findLeastBusyCapable(payload: WorkerTranslatePayload): PoolMember | null {
		let best: PoolMember | null = null;

		for (const member of members) {
			if (!isReady(member) || !serves(member, payload)) {
				continue;
			}

			if (best === null || member.inFlight < best.inFlight) {
				best = member;
			}
		}

		return best;
	}

	function findLeastBusyReady(): PoolMember | null {
		let best: PoolMember | null = null;

		for (const member of members) {
			if (!isReady(member)) {
				continue;
			}

			if (best === null || member.inFlight < best.inFlight) {
				best = member;
			}
		}

		return best;
	}

	function isReady(member: PoolMember): boolean {
		return member.host.getStatus().status === 'ready';
	}

	function serves(member: PoolMember, payload: WorkerTranslatePayload): boolean {
		const loaded = new Set(member.host.getStatus().loadedModelIds);

		return payload.modelIds.every((modelId) => loaded.has(modelId));
	}

	function grow(): Promise<void> {
		if (growth === null) {
			growth = bringUpMember().finally(() => {
				growth = null;
			});
		}

		return growth;
	}

	async function bringUpMember(): Promise<void> {
		const member = addMember();

		try {
			await member.host.initialize();

			for (const payload of loadedRegistry.values()) {
				await member.host.loadModel(payload);
			}
		} catch {
			// An extra instance is an optimization: a failed bring-up must not fail the request that asked
			// for it, so the instance is dropped and the pool keeps serving from the instances that are alive.
			try {
				await member.host.dispose({ reason: 'reconfiguration' });
			} catch {
				// The instance is already unusable; dropping the reference is enough.
			}

			removeMember(member);
		}
	}

	function release(member: PoolMember): void {
		member.inFlight = Math.max(0, member.inFlight - 1);
		scheduleIdleRelease(member);
	}

	function scheduleIdleRelease(member: PoolMember): void {
		if (idleReleaseMs === 0 || member === members[0]) {
			return;
		}

		clearReleaseTimer(member);

		member.releaseTimer = setTimeout(() => {
			member.releaseTimer = null;

			if (member === members[0] || member.inFlight > 0 || growth !== null) {
				scheduleIdleRelease(member);
				return;
			}

			removeMember(member);
			void member.host.dispose({ reason: 'idle' }).catch(() => undefined);
		}, idleReleaseMs);
	}

	function clearReleaseTimer(member: PoolMember): void {
		if (member.releaseTimer !== null) {
			clearTimeout(member.releaseTimer);
			member.releaseTimer = null;
		}
	}

	function aggregateStatus(): EngineStatus {
		if (members.length === 0) {
			return initializing ? 'initializing' : 'uninitialized';
		}

		const statuses = members.map((member) => member.host.getStatus().status);

		if (statuses.includes('error')) {
			return 'error';
		}

		if (statuses.every((status) => status === 'ready')) {
			return 'ready';
		}

		if (statuses.includes('disposing')) {
			return 'disposing';
		}

		return 'initializing';
	}

	// The primary instance carries every model the caller loaded and every extra instance is brought up to
	// the same registry, so the reported set stays stable while an extra instance is still loading.
	function aggregateLoadedModelIds(): string[] {
		if (members.length === 0) {
			return [];
		}

		return [...members[0]!.host.getStatus().loadedModelIds];
	}

	function broadcast<T>(
		task: (member: PoolMember) => Promise<T>,
		failureCode: ProtocolError['code'],
	): Promise<Array<Settled<T>>> {
		return Promise.all(
			members.map(async (member): Promise<Settled<T>> => {
				try {
					return { ok: true, value: await task(member) };
				} catch (error) {
					return { ok: false, error: toProtocolError(error, failureCode) };
				}
			}),
		);
	}

	function unwrapResults<T>(
		results: Array<Settled<T>>,
		options?: { tolerateFailures?: boolean },
	): T[] {
		const values: T[] = [];

		for (const result of results) {
			if (!result.ok) {
				if (options?.tolerateFailures === true) {
					continue;
				}

				throw result.error;
			}

			values.push(result.value);
		}

		return values;
	}

	function notifyStatusListeners(): void {
		const status = aggregateStatus();

		if (status === lastStatus) {
			return;
		}

		lastStatus = status;

		const event: EngineStatusChangedEvent = { status, loadedModelIds: aggregateLoadedModelIds() };

		for (const listener of [...statusListeners]) {
			try {
				listener(event);
			} catch {
				// A failing listener must not affect the pool or the other listeners.
			}
		}
	}

	function enqueueOperation<T>(operation: () => Promise<T>): Promise<T> {
		const guarded = () => {
			requireNotDestroyed();

			return operation();
		};

		const result = queueTail.then(guarded, guarded);

		queueTail = result.then(
			() => undefined,
			() => undefined,
		);

		return result;
	}

	return {
		initialize,
		dispose,
		loadModel,
		unloadModel,
		translate,
		cancelTranslation,
		getStatus,
		onStatusChanged,
		destroy,
	};
}

function toProtocolError(error: unknown, code: ProtocolError['code']): ProtocolError {
	if (isProtocolError(error)) {
		return error;
	}

	return createProtocolError(code, error instanceof Error ? error.message : String(error));
}

function createDisposedError(): ProtocolError {
	return createProtocolError('ENGINE_DISPOSED', 'The engine host pool has been destroyed.');
}
