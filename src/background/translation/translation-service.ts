import type { RouteCandidate } from '@/models/route-planner';
import type { ModelCatalogApi } from '@/models';
import { normalizeLanguageTag } from '@/models/language';
import type { ModelManager } from '@/background/models/model-manager';
import type {
	ModelUsageCoordinator,
	ModelUsageLease,
} from '@/background/models/model-usage-coordinator';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import type { ProtocolError } from '@/shared/messaging/errors';
import { createProtocolError } from '@/shared/messaging/errors';
import type {
	TranslationCancelPayload,
	TranslationCancelReason,
	TranslationCancelResult,
	TranslationResult,
	TranslationRoute,
	TranslationStartPayload,
} from '@/shared/messaging/messages';

export type TranslationServiceOptions = {
	catalog: ModelCatalogApi;
	modelManager: ModelManager;
	engineAdapter: EngineHostAdapter;
	usageCoordinator: ModelUsageCoordinator;
};

export type TranslationService = {
	start: (
		payload: TranslationStartPayload,
		context: { requestId: string },
	) => Promise<TranslationResult>;
	cancel: (payload: TranslationCancelPayload) => Promise<TranslationCancelResult>;
};

type ActiveTranslation = {
	stage: 'preparing' | 'translating';
	cancelled: boolean;
	cancelReason?: TranslationCancelReason;
};

// Repeated cancel calls after a lost response must stay stable: recently cancelled
// request ids are remembered for a bounded time so a retry answers {cancelled: true}
// instead of a misleading false (protocol.md §9).
const RECENT_CANCELLATION_TTL_MS = 60_000;
const RECENT_CANCELLATION_LIMIT = 200;

export function createTranslationService(options: TranslationServiceOptions): TranslationService {
	const { catalog, modelManager, engineAdapter, usageCoordinator } = options;

	const activeTranslations = new Map<string, ActiveTranslation>();
	const recentCancellations = new Map<string, number>();

	async function start(
		payload: TranslationStartPayload,
		context: { requestId: string },
	): Promise<TranslationResult> {
		const requestId = context.requestId;

		if (activeTranslations.has(requestId)) {
			throw createProtocolError(
				'INVALID_PAYLOAD',
				`A translation with requestId "${requestId}" is already active.`,
				{ retryable: false },
			);
		}

		const operation: ActiveTranslation = { stage: 'preparing', cancelled: false };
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
			// The catalog knows the pair only via pivot routes, but the worker accepts
			// exactly one model today (issues #44–46, pivot deferred to #60): downloading
			// two models would never make this pair executable.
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

		const candidates = selectRequestedRoute(directCandidates, payload.route);
		const { candidate: selected, lease } = await selectAvailableCandidate(
			candidates,
			operation,
			requestId,
		);

		// The lease covers the whole translation: deletion must drain only after the
		// model is no longer in use (models.md §10.1).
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
				{ modelIds: [...selected.route.modelIds], segments: [payload.text] },
				{ requestId },
			);

			scheduleCancelReissue(requestId, operation);

			const workerResult = await translatePromise;

			if (operation.cancelled) {
				throw requestCancelled(requestId);
			}

			return buildTranslationResult(workerResult, selected, payload);
		} finally {
			lease.release();
		}
	}

	// A cancel issued while the translate request is still being delivered can reach
	// the worker first and find nothing to cancel. One event-loop turn after the
	// request was handed to the adapter, a recorded cancellation is re-applied: FIFO
	// runtime messaging guarantees this cancel lands after the translate request, and
	// a completed-and-removed operation is skipped.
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

	function selectRequestedRoute(
		directCandidates: RouteCandidate[],
		route: TranslationRoute | undefined,
	): RouteCandidate[] {
		if (route === undefined) {
			return directCandidates;
		}

		// A caller-supplied route is never trusted: it must exactly match one resolved
		// direct candidate (languages sequence and modelIds order) to be usable.
		const matching = directCandidates.find(
			(candidate) =>
				arraysEqual(candidate.route.languages, route.languages) &&
				arraysEqual(candidate.route.modelIds, route.modelIds),
		);

		if (!matching) {
			throw createProtocolError(
				'INVALID_PAYLOAD',
				'The supplied route does not match a supported direct route for the requested language pair.',
				{ details: { route }, retryable: false },
			);
		}

		return [matching];
	}

	async function selectAvailableCandidate(
		candidates: RouteCandidate[],
		operation: ActiveTranslation,
		requestId: string,
	): Promise<{ candidate: RouteCandidate; lease: ModelUsageLease }> {
		let lastMissing: Array<{ modelId: string; status: string }> = [];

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

				lastMissing = checks.map((check) => ({
					modelId: check.modelId,
					status: check.status,
				}));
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
		workerResult: { segments: Array<{ index: number; text: string }> },
		candidate: RouteCandidate,
		payload: TranslationStartPayload,
	): TranslationResult {
		// Segment correlation is by explicit index, not array order (bergamot.md §14.3).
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

		return {
			translatedText: segment.text,
			sourceLanguage: payload.sourceLanguage,
			targetLanguage: payload.targetLanguage,
			route: {
				languages: [...candidate.route.languages],
				modelIds: [...candidate.route.modelIds],
			},
		};
	}

	async function cancel(payload: TranslationCancelPayload): Promise<TranslationCancelResult> {
		pruneRecentCancellations();

		const operation = activeTranslations.get(payload.targetRequestId);

		if (!operation) {
			return { cancelled: recentCancellations.has(payload.targetRequestId) };
		}

		operation.cancelled = true;
		operation.cancelReason = payload.reason ?? 'user';

		if (operation.stage === 'translating') {
			// The worker delegation is best-effort: the service registry, not the
			// worker's answer, decides the reported outcome.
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

function arraysEqual(left: readonly string[], right: readonly string[]): boolean {
	return left.length === right.length && left.every((value, index) => value === right[index]);
}
