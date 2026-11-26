import type { RouteCandidate } from '@/models/route-planner';
import type { ModelCatalogApi } from '@/models/catalog';
import { normalizeLanguageTag } from '@/models/language';
import type { ModelManager } from '@/background/models/model-manager';
import type {
	ModelUsageCoordinator,
	ModelUsageLease,
} from '@/background/models/model-usage-coordinator';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { EMPTY_SNAPSHOT } from '@/overlay/snapshot';
import { applyOverlayToSegment } from '@/overlay/pipeline';
import { findExactSegmentRule } from '@/overlay/fast-path';
import { renderOverlayTarget } from '@/overlay/target-case';
import type { LanguagePair } from '@/overlay/selector';
import type { OverlaySnapshot } from '@/overlay/types';
import type { WorkerTranslateResult } from '@/shared/engine-contracts';
import type { ProtocolError } from '@/shared/messaging/protocol';
import { createProtocolError } from '@/shared/messaging/protocol';
import type {
	ModelStatus,
	TranslationCancelPayload,
	TranslationCancelReason,
	TranslationCancelResult,
	TranslationResult,
	TranslationStartPayload,
} from '@/shared/messaging/messages';
import type { OverlayProvider } from './overlay-provider';
import { createOverlayLanguage } from './overlay-provider';

export type TranslationServiceOptions = {
	catalog: ModelCatalogApi;
	modelManager: ModelManager;
	engineAdapter: EngineHostAdapter;
	usageCoordinator: ModelUsageCoordinator;
	overlay: OverlayProvider;
};

export type TranslationStartOwnership = {
	requestId: string;
	// Identifies the caller that opened the translation; null means a trusted
	// internal caller that may cancel any operation.
	ownerKey?: string | null;
};

export type TranslationCancelOwnership = {
	ownerKey?: string | null;
};

export type TranslationService = {
	start: (
		payload: TranslationStartPayload,
		context: TranslationStartOwnership,
	) => Promise<TranslationResult>;
	cancel: (
		payload: TranslationCancelPayload,
		context?: TranslationCancelOwnership,
	) => Promise<TranslationCancelResult>;
};

type ActiveTranslation = {
	stage: 'preparing' | 'translating';
	cancelled: boolean;
	cancelReason?: TranslationCancelReason;
	ownerKey: string | null;
};

const RECENT_CANCELLATION_TTL_MS = 60_000;
const RECENT_CANCELLATION_LIMIT = 200;
const MAX_LOADED_MODELS = 4;

export function createTranslationService(options: TranslationServiceOptions): TranslationService {
	const { catalog, modelManager, engineAdapter, usageCoordinator, overlay } = options;

	const activeTranslations = new Map<string, ActiveTranslation>();
	const recentCancellations = new Map<string, number>();
	const modelUsageOrder = new Map<string, number>();
	let usageSequence = 0;

	async function start(
		payload: TranslationStartPayload,
		context: TranslationStartOwnership,
	): Promise<TranslationResult> {
		const requestId = context.requestId;

		if (activeTranslations.has(requestId)) {
			throw createProtocolError(
				'INVALID_PAYLOAD',
				`A translation with requestId "${requestId}" is already active.`,
				{ retryable: false },
			);
		}

		const operation: ActiveTranslation = {
			stage: 'preparing',
			cancelled: false,
			ownerKey: context.ownerKey ?? null,
		};
		activeTranslations.set(requestId, operation);

		try {
			return await runTranslation(payload, requestId, operation);
		} finally {
			activeTranslations.delete(requestId);
		}
	}

	async function runTranslation(
		payload: TranslationStartPayload,
		requestId: string,
		operation: ActiveTranslation,
	): Promise<TranslationResult> {
		const resolution = catalog.resolveRouteCandidates(
			payload.sourceLanguage,
			payload.targetLanguage,
		);

		if (resolution.status === 'identity') {
			const language = identityLanguage(payload.sourceLanguage);

			return {
				translatedText: payload.text,
				sourceLanguage: language,
				targetLanguage: identityLanguage(payload.targetLanguage),
				route: { languages: [language, language], modelIds: [] },
			};
		}

		if (resolution.status === 'unsupported') {
			throw unsupportedLanguagePair(payload.sourceLanguage, payload.targetLanguage);
		}

		const directCandidates = resolution.candidates.filter(
			(candidate) => candidate.kind === 'direct',
		);

		if (directCandidates.length === 0) {
			throw createProtocolError(
				'UNSUPPORTED_ROUTE',
				`The pair ${payload.sourceLanguage} → ${payload.targetLanguage} is only routable via pivoting, which is not supported yet.`,
				{
					details: {
						reason: 'pivot',
						sourceLanguage: payload.sourceLanguage,
						targetLanguage: payload.targetLanguage,
					},
					retryable: false,
				},
			);
		}

		// One snapshot per request: rules edited while the engine is busy must not change the text a
		// request is answered with, and the fingerprint the response echoes has to be the one applied.
		const snapshot = await overlaySnapshot();
		const pair = overlayPair(payload);
		const fastPath = fastPathResult(payload, pair, snapshot);

		if (fastPath !== null) {
			return fastPath;
		}

		const { candidate: selected, lease } = await selectAvailableCandidate(
			directCandidates,
			operation,
			requestId,
		);

		try {
			assertNotCancelled(operation, requestId);

			await engineAdapter.initialize();
			assertNotCancelled(operation, requestId);

			for (const modelId of selected.route.modelIds) {
				const entry = catalog.findModel(modelId);

				if (!entry) {
					throw createProtocolError(
						'INTERNAL_ERROR',
						`Route model "${modelId}" is not in the catalog.`,
						{ retryable: false },
					);
				}

				await engineAdapter.loadModel({
					modelId: entry.id,
					revision: entry.revision,
					sourceLanguage: entry.sourceLanguage,
					targetLanguage: entry.targetLanguage,
				});
				assertNotCancelled(operation, requestId);
			}

			operation.stage = 'translating';

			const translatePromise = engineAdapter.translate(
				{
					modelIds: [...selected.route.modelIds],
					segments: [payload.text],
					options: { html: payload.format === 'html' },
				},
				{ requestId },
			);

			scheduleCancelReissue(requestId, operation);

			const workerResult = await translatePromise;

			if (operation.cancelled) {
				throw requestCancelled(requestId);
			}

			return buildTranslationResult(workerResult, selected, payload, pair, snapshot);
		} finally {
			lease.release();
			for (const modelId of selected.route.modelIds) {
				modelUsageOrder.set(modelId, ++usageSequence);
			}

			void trimLoadedModels();
		}
	}

	// Loaded models are kept for reuse across translations, but nothing bounded
	// their count: translating many pairs grew the worker's memory without
	// limit. After each translation the least recently used models beyond the
	// cap are unloaded; leased models are never evicted.
	async function trimLoadedModels(): Promise<void> {
		const status = await engineAdapter.getStatus().catch(() => null);

		if (status === null || status.status !== 'ready') {
			return;
		}

		const loaded = status.loadedModelIds;

		if (loaded.length <= MAX_LOADED_MODELS) {
			return;
		}

		const leased = usageCoordinator.leasedModelIds();
		const evictionCount = loaded.length - MAX_LOADED_MODELS;
		const evictable = [...loaded]
			.filter((modelId) => !leased.has(modelId))
			.sort((a, b) => (modelUsageOrder.get(a) ?? 0) - (modelUsageOrder.get(b) ?? 0));

		for (const modelId of evictable.slice(0, evictionCount)) {
			await engineAdapter.unloadModel({ modelId }).catch(() => undefined);
			modelUsageOrder.delete(modelId);
		}
	}

	// One event-loop turn after the adapter received the request: FIFO runtime messaging
	// puts this cancel on the wire after the translate request, so a cancellation that
	// raced ahead of the delivery is still applied by the worker.
	function scheduleCancelReissue(requestId: string, operation: ActiveTranslation): void {
		setTimeout(() => {
			if (activeTranslations.get(requestId) !== operation || !operation.cancelled) {
				return;
			}

			void engineAdapter
				.cancelTranslation({
					targetRequestId: requestId,
					reason: operation.cancelReason ?? 'user',
				})
				.catch(() => undefined);
		}, 0);
	}

	function identityLanguage(tag: string): string {
		return catalog.normalizeLanguage(tag) ?? normalizeLanguageTag(tag) ?? tag;
	}

	async function selectAvailableCandidate(
		candidates: RouteCandidate[],
		operation: ActiveTranslation,
		requestId: string,
	): Promise<{ candidate: RouteCandidate; lease: ModelUsageLease }> {
		let lastMissing: Array<{ modelId: string; status: ModelStatus; operationId?: string }> = [];

		for (const candidate of candidates) {
			// The lease is taken before the installation check: a deletion that starts
			// between the check and the load would otherwise go unnoticed, and a model
			// deleted between acquire and check is detected by the check itself.
			const lease = await usageCoordinator.acquire(candidate.route.modelIds);
			let selected = false;

			try {
				assertNotCancelled(operation, requestId);

				const checks = await Promise.all(
					candidate.route.modelIds.map((modelId) => modelManager.checkModel(modelId)),
				);
				const missing = checks.filter((check) => !check.available);

				if (missing.length === 0) {
					selected = true;

					return { candidate, lease };
				}

				lastMissing = checks.map((check) => {
					const missing: { modelId: string; status: ModelStatus; operationId?: string } = {
						modelId: check.modelId,
						status: check.status,
					};

					if (check.operationId !== undefined) {
						missing.operationId = check.operationId;
					}

					return missing;
				});
			} finally {
				if (!selected) {
					lease.release();
				}
			}
		}

		throw createProtocolError(
			'MODEL_NOT_FOUND',
			'None of the candidate routes has all required models installed.',
			{
				details: { models: lastMissing },
				retryable: false,
			},
		);
	}

	function buildTranslationResult(
		workerResult: WorkerTranslateResult,
		candidate: RouteCandidate,
		payload: TranslationStartPayload,
		pair: LanguagePair,
		snapshot: OverlaySnapshot,
	): TranslationResult {
		if (workerResult.segments.length !== 1) {
			throw createProtocolError(
				'TRANSLATION_FAILED',
				`The engine returned ${workerResult.segments.length} segments for a single-segment request.`,
			);
		}

		const segment = workerResult.segments.find((entry) => entry.index === 0);

		if (!segment) {
			throw createProtocolError(
				'TRANSLATION_FAILED',
				'The engine result does not contain a segment with index 0.',
			);
		}

		// With no rules in the snapshot this returns the segment text unchanged, which is the whole
		// current behaviour of the engine path.
		const applied = applyOverlayToSegment({
			snapshot,
			pair,
			mapper: overlay.mapper,
			format: payload.format,
			sourceText: payload.text,
			translatedText: segment.text,
			sentences: segment.sentences,
		});

		const result: TranslationResult = {
			translatedText: applied.text,
			sourceLanguage: payload.sourceLanguage,
			targetLanguage: payload.targetLanguage,
			route: {
				languages: [...candidate.route.languages],
				modelIds: [...candidate.route.modelIds],
			},
		};

		// The fingerprint is echoed only while rules were in play, so a request that ran without an
		// overlay keeps the exact wire shape the caches and the older builds already understand.
		if (snapshot.rules.length === 0) {
			return result;
		}

		return {
			...result,
			dictionaryFingerprint: snapshot.fingerprint,
			overlayAppliedCount: applied.appliedCount,
			overlaySource: applied.appliedCount > 0 ? 'engine+overlay' : 'engine',
		};
	}

	// A rule that covers the whole segment leaves nothing to translate, so the request is answered
	// without a usage lease, without initializing the engine and without loading a model.
	function fastPathResult(
		payload: TranslationStartPayload,
		pair: LanguagePair,
		snapshot: OverlaySnapshot,
	): TranslationResult | null {
		// TODO: Cover html segments once a mapper can locate a term inside the marker serialization
		// without dropping a reference marker (dictionaries.md §8, R-34).
		if (payload.format !== 'text') {
			return null;
		}

		const rule = findExactSegmentRule({ text: payload.text, snapshot, pair });

		if (rule === null) {
			return null;
		}

		return {
			translatedText: renderOverlayTarget(rule, payload.text),
			sourceLanguage: payload.sourceLanguage,
			targetLanguage: payload.targetLanguage,
			route: { languages: [pair.sourceLanguage, pair.targetLanguage], modelIds: [] },
			dictionaryFingerprint: snapshot.fingerprint,
			overlayAppliedCount: 1,
			overlaySource: 'rule',
		};
	}

	// The overlay is the one layer a translation request can afford to lose, so neither an unreadable
	// store nor a rejecting provider may turn into a failed translation (dictionaries.md §10).
	async function overlaySnapshot(): Promise<OverlaySnapshot> {
		try {
			return (await overlay.snapshot()) ?? EMPTY_SNAPSHOT;
		} catch {
			return EMPTY_SNAPSHOT;
		}
	}

	function overlayPair(payload: TranslationStartPayload): LanguagePair {
		return {
			sourceLanguage: overlayLanguage(payload.sourceLanguage),
			targetLanguage: overlayLanguage(payload.targetLanguage),
		};
	}

	// The same rule the editing surface resolves stored rows with, from the one place it is written.
	const overlayLanguage = createOverlayLanguage(catalog);

	async function cancel(
		payload: TranslationCancelPayload,
		context: TranslationCancelOwnership = {},
	): Promise<TranslationCancelResult> {
		pruneRecentCancellations();

		const operation = activeTranslations.get(payload.targetRequestId);

		if (!operation) {
			return { cancelled: recentCancellations.has(payload.targetRequestId) };
		}

		// Content callers may cancel only the operations their own tab opened;
		// internal callers are trusted with any operation.
		const callerKey = context.ownerKey ?? null;

		if (callerKey !== null && operation.ownerKey !== callerKey) {
			return { cancelled: false };
		}

		operation.cancelled = true;
		operation.cancelReason = payload.reason ?? 'user';

		if (operation.stage === 'translating') {
			await engineAdapter
				.cancelTranslation({
					targetRequestId: payload.targetRequestId,
					reason: operation.cancelReason,
				})
				.catch(() => undefined);
		}

		recordCancellation(payload.targetRequestId);

		return { cancelled: true };
	}

	function assertNotCancelled(operation: ActiveTranslation, requestId: string): void {
		if (operation.cancelled) {
			throw requestCancelled(requestId);
		}
	}

	function requestCancelled(requestId: string): ProtocolError {
		return createProtocolError('REQUEST_CANCELLED', `Translation "${requestId}" was cancelled.`, {
			details: { targetRequestId: requestId },
			retryable: false,
		});
	}

	function unsupportedLanguagePair(sourceLanguage: string, targetLanguage: string): ProtocolError {
		return createProtocolError(
			'UNSUPPORTED_LANGUAGE_PAIR',
			`The pair ${sourceLanguage} → ${targetLanguage} is not supported.`,
			{ details: { sourceLanguage, targetLanguage }, retryable: false },
		);
	}

	function recordCancellation(requestId: string): void {
		recentCancellations.set(requestId, Date.now());

		while (recentCancellations.size > RECENT_CANCELLATION_LIMIT) {
			const oldest = recentCancellations.keys().next().value;

			if (oldest === undefined) {
				break;
			}

			recentCancellations.delete(oldest);
		}
	}

	function pruneRecentCancellations(): void {
		const nowMs = Date.now();

		for (const [requestId, cancelledAt] of recentCancellations) {
			if (nowMs - cancelledAt > RECENT_CANCELLATION_TTL_MS) {
				recentCancellations.delete(requestId);
			}
		}
	}

	return {
		start,
		cancel,
	};
}
