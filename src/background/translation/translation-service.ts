import type { RouteCandidate } from '@/models/route-planner';
import { candidateLanguages, candidateModelIds, candidateRoute } from '@/models/route-candidate';
import type { ModelCatalogApi } from '@/models/catalog';
import type { ModelCatalogEntry } from '@/models/types';
import { normalizeLanguageTag } from '@/models/language';
import type { ModelManager } from '@/background/models/model-manager';
import type {
	ModelUsageCoordinator,
	ModelUsageLease,
} from '@/background/models/model-usage-coordinator';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { EMPTY_SNAPSHOT } from '@/overlay/snapshot';
import { applyOverlayToSegment } from '@/overlay/pipeline';
import { composePivotSentenceRanges } from '@/overlay/pivot-ranges';
import { verifyHtmlStructure } from './html-structure';
import {
	findExactKeepWord,
	findExactSegmentRule,
	findExactUserSegmentRule,
	replaceSingleHtmlTextPart,
	visibleTextOfHtmlSegment,
} from '@/overlay/fast-path';
import { renderOverlayTarget } from '@/overlay/target-case';
import type { LanguagePair } from '@/overlay/selector';
import type { EngineSentenceRange } from '@/overlay/mapping';
import type { OverlaySnapshot } from '@/overlay/types';
import type { WorkerTranslateResult } from '@/shared/engine-contracts';
import type { ProtocolError } from '@/shared/messaging/protocol';
import { createProtocolError, isProtocolError } from '@/shared/messaging/protocol';
import type {
	EngineLoadModelResult,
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
	stage: 'preloading' | 'leg1' | 'betweenLegs' | 'leg2';
	cancelled: boolean;
	cancelReason?: TranslationCancelReason;
	ownerKey: string | null;
	activeLegRequestId?: string;
};

type MissingModel = {
	modelId: string;
	status: ModelStatus;
	operationId?: string;
};

type CandidateAttempt =
	| { status: 'selected'; candidate: RouteCandidate; lease: ModelUsageLease }
	| { status: 'unavailable'; candidate: RouteCandidate; missing: MissingModel[] }
	| { status: 'load-failed'; candidate: RouteCandidate; error: ProtocolError };

type LoadFailureReason = 'missing-files' | 'corrupt' | 'initialization' | 'insufficient-memory';

type TranslatedRoute = {
	text: string;
	appliedCount: number;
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
	let engineReady = false;
	let trimming = false;
	const loadedModels = new Map<string, string>();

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
			stage: 'preloading',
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

		const snapshot = await overlaySnapshot();
		const keepText =
			payload.format === 'html' ? visibleTextOfHtmlSegment(payload.text) : payload.text;
		const htmlIsValid =
			payload.format !== 'html' || verifyHtmlStructure(payload.text, payload.text).valid;
		const keepWord = htmlIsValid ? findExactKeepWord(keepText, snapshot) : null;

		if (keepWord !== null) {
			const pair = overlayPair(payload);
			const override = findExactUserSegmentRule({ text: keepText, snapshot, pair });
			const target =
				override === null
					? null
					: renderOverlayTarget(
							override,
							payload.format === 'html' ? keepText.trim() : payload.text,
						);
			const translatedText =
				target === null
					? payload.text
					: payload.format === 'html'
						? (replaceSingleHtmlTextPart(payload.text, target) ?? payload.text)
						: target;

			return {
				translatedText,
				sourceLanguage: payload.sourceLanguage,
				targetLanguage: payload.targetLanguage,
				route: { languages: [payload.sourceLanguage, payload.targetLanguage], modelIds: [] },
				dictionaryFingerprint: snapshot.fingerprint,
				overlayAppliedCount: 1,
				overlaySource: 'rule',
			};
		}

		if (resolution.status === 'unsupported') {
			throw unsupportedLanguagePair(payload.sourceLanguage, payload.targetLanguage);
		}

		if (resolution.candidates.length === 0) {
			throw createProtocolError(
				'UNSUPPORTED_ROUTE',
				`The pair ${payload.sourceLanguage} → ${payload.targetLanguage} has no executable route.`,
				{
					details: {
						reason: 'route',
						sourceLanguage: payload.sourceLanguage,
						targetLanguage: payload.targetLanguage,
					},
					retryable: false,
				},
			);
		}

		// One snapshot per request: rules edited while the engine is busy must not change the text a
		// request is answered with, and the fingerprint the response echoes has to be the one applied.
		const pair = overlayPair(payload);
		const fastPath = fastPathResult(payload, pair, snapshot);

		if (fastPath !== null) {
			return fastPath;
		}

		const { candidate: selected, lease } = await selectAvailableCandidate(
			resolution.candidates,
			operation,
			requestId,
		);

		try {
			assertNotCancelled(operation, requestId);

			const translated = await translateCandidate(
				selected,
				payload,
				operation,
				requestId,
				snapshot,
			);

			if (operation.cancelled) {
				throw requestCancelled(requestId);
			}

			return buildTranslationResult(
				translated.text,
				translated.appliedCount,
				selected,
				payload,
				snapshot,
			);
		} catch (error) {
			throw classifyTranslationFailure(error, requestId);
		} finally {
			operation.activeLegRequestId = undefined;
			lease.release();
			for (const modelId of candidateModelIds(selected)) {
				modelUsageOrder.set(modelId, ++usageSequence);
			}

			void trimLoadedModels();
		}
	}

	async function loadCandidateModels(
		candidate: RouteCandidate,
		operation: ActiveTranslation,
		requestId: string,
	): Promise<void> {
		for (const modelId of candidateModelIds(candidate)) {
			const entry = catalog.findModel(modelId);

			if (!entry) {
				throw createProtocolError(
					'INTERNAL_ERROR',
					`Route model "${modelId}" is not in the catalog.`,
					{ retryable: false },
				);
			}

			assertNotCancelled(operation, requestId);
			await ensureModelLoaded(entry, operation, requestId);
			assertNotCancelled(operation, requestId);
		}
	}

	async function ensureModelLoaded(
		entry: ModelCatalogEntry,
		operation: ActiveTranslation,
		requestId: string,
	): Promise<void> {
		if (loadedModels.get(entry.id) === entry.revision) {
			return;
		}

		try {
			await requestModelLoad(entry);
		} catch (error) {
			loadedModels.delete(entry.id);
			modelManager.invalidateCheck(entry.id);
			assertNotCancelled(operation, requestId);

			if (!isEngineNotReady(error)) {
				throw loadFailure(error, entry.id);
			}

			await recoverEngine(operation, requestId);

			try {
				await requestModelLoad(entry);
			} catch (retryError) {
				loadedModels.delete(entry.id);
				modelManager.invalidateCheck(entry.id);
				assertNotCancelled(operation, requestId);
				throw loadFailure(retryError, entry.id);
			}
		}

		loadedModels.set(entry.id, entry.revision);
	}

	function requestModelLoad(entry: ModelCatalogEntry): Promise<EngineLoadModelResult> {
		return engineAdapter.loadModel({
			modelId: entry.id,
			revision: entry.revision,
			sourceLanguage: entry.sourceLanguage,
			targetLanguage: entry.targetLanguage,
		});
	}

	async function recoverEngine(operation: ActiveTranslation, requestId: string): Promise<void> {
		assertNotCancelled(operation, requestId);

		engineReady = false;
		loadedModels.clear();

		await ensureEngineReady();
		assertNotCancelled(operation, requestId);
	}

	async function ensureEngineReady(): Promise<void> {
		if (engineReady) {
			return;
		}

		await engineAdapter.initialize();
		engineReady = true;
	}

	function isEngineNotReady(error: unknown): boolean {
		return isProtocolError(error) && error.code === 'ENGINE_NOT_READY';
	}

	async function translateCandidate(
		candidate: RouteCandidate,
		payload: TranslationStartPayload,
		operation: ActiveTranslation,
		requestId: string,
		snapshot: OverlaySnapshot,
	): Promise<TranslatedRoute> {
		const [firstLeg, secondLeg] = candidate.legs;
		const formatOptions = { html: payload.format === 'html' };
		const appliedTotal = { count: 0 };

		operation.stage = 'leg1';
		operation.activeLegRequestId = requestId;

		const firstPromise = translateLegWithRecovery(
			firstLeg!,
			payload.text,
			formatOptions,
			operation,
			requestId,
		);
		scheduleCancelReissue(requestId, operation, requestId);

		const firstResult = await firstPromise;
		operation.activeLegRequestId = undefined;

		const firstSegment = requireTranslatedSegment(firstResult, requestId);
		assertHtmlStructure(payload.format, payload.text, firstSegment.text);

		const firstOutcome = applyLegOverlay(
			snapshot,
			firstLeg!,
			payload.format,
			payload.text,
			firstSegment.text,
			firstSegment.sentences,
		);
		appliedTotal.count += firstOutcome.appliedCount;

		if (secondLeg === undefined) {
			return { text: firstOutcome.text, appliedCount: appliedTotal.count };
		}

		operation.stage = 'betweenLegs';

		if (operation.cancelled) {
			throw requestCancelled(requestId);
		}

		const secondLegRequestId = `${requestId}:leg-2`;
		operation.stage = 'leg2';
		operation.activeLegRequestId = secondLegRequestId;

		const secondPromise = translateLegWithRecovery(
			secondLeg,
			firstOutcome.text,
			formatOptions,
			operation,
			secondLegRequestId,
		);
		scheduleCancelReissue(requestId, operation, secondLegRequestId);

		const secondResult = await secondPromise;
		operation.activeLegRequestId = undefined;

		if (operation.cancelled) {
			throw requestCancelled(requestId);
		}

		const secondSegment = requireTranslatedSegment(secondResult, secondLegRequestId);
		assertHtmlStructure(payload.format, firstOutcome.text, secondSegment.text);

		const secondOutcome = applyLegOverlay(
			snapshot,
			secondLeg,
			payload.format,
			firstOutcome.text,
			secondSegment.text,
			secondSegment.sentences,
		);
		appliedTotal.count += secondOutcome.appliedCount;

		const overallRanges = composePivotSentenceRanges(
			payload.text,
			firstSegment.text,
			secondOutcome.text,
			firstSegment.sentences,
			secondSegment.sentences,
			firstOutcome.appliedCount > 0 || secondOutcome.appliedCount > 0,
		);

		const overallPair: LanguagePair = {
			sourceLanguage: overlayLanguage(firstLeg!.sourceLanguage),
			targetLanguage: overlayLanguage(secondLeg.targetLanguage),
		};

		const overallOutcome = applyOverlayToSegment({
			snapshot,
			pair: overallPair,
			mapper: overlay.mapper,
			format: payload.format,
			matchText: payload.text,
			targetText: secondOutcome.text,
			sentences: overallRanges,
		});
		appliedTotal.count += overallOutcome.appliedCount;

		return { text: overallOutcome.text, appliedCount: appliedTotal.count };
	}

	function translateLegWithRecovery(
		leg: RouteCandidate['legs'][number],
		text: string,
		formatOptions: { html: boolean },
		operation: ActiveTranslation,
		requestId: string,
	): Promise<WorkerTranslateResult> {
		const payload = {
			modelIds: [leg.model.id],
			segments: [text],
			options: formatOptions,
		};

		return engineAdapter.translate(payload, { requestId }).catch(async (error: unknown) => {
			assertNotCancelled(operation, requestId);

			if (isEngineNotReady(error)) {
				await recoverEngine(operation, requestId);
				await ensureModelLoaded(leg.model, operation, requestId);

				return engineAdapter.translate(payload, { requestId });
			}

			if (isProtocolError(error) && error.code === 'MODEL_NOT_FOUND') {
				// The host still tracks the model but the worker does not have it,
				// which its own load would answer with "reused"; the unload clears
				// both registries before the reload.
				loadedModels.delete(leg.model.id);
				await engineAdapter.unloadModel({ modelId: leg.model.id }).catch(() => undefined);
				await ensureModelLoaded(leg.model, operation, requestId);

				return engineAdapter.translate(payload, { requestId });
			}

			throw error;
		});
	}

	function applyLegOverlay(
		snapshot: OverlaySnapshot,
		leg: RouteCandidate['legs'][number],
		format: TranslationStartPayload['format'],
		matchText: string,
		targetText: string,
		sentences: readonly EngineSentenceRange[],
	) {
		return applyOverlayToSegment({
			snapshot,
			pair: {
				sourceLanguage: overlayLanguage(leg.sourceLanguage),
				targetLanguage: overlayLanguage(leg.targetLanguage),
			},
			mapper: overlay.mapper,
			format,
			matchText,
			targetText,
			sentences,
		});
	}

	function requireTranslatedSegment(
		result: WorkerTranslateResult,
		requestId: string,
	): WorkerTranslateResult['segments'][number] {
		const [segment] = result.segments;

		if (result.segments.length !== 1 || segment?.index !== 0) {
			throw createProtocolError(
				'TRANSLATION_FAILED',
				`Translation "${requestId}" did not return exactly one segment at index 0.`,
				{ details: { requestId }, retryable: false },
			);
		}

		return segment;
	}

	function assertHtmlStructure(
		format: TranslationStartPayload['format'],
		expected: string,
		actual: string,
	): void {
		if (format !== 'html') {
			return;
		}

		const result = verifyHtmlStructure(expected, actual);

		if (!result.valid) {
			throw createProtocolError('TRANSLATION_FAILED', result.detail, {
				details: { reason: 'html-structure' },
				retryable: true,
			});
		}
	}

	// Loaded models are kept for reuse across translations, but nothing bounded
	// their count: translating many pairs grew the worker's memory without
	// limit. After each translation the least recently used models beyond the
	// cap are unloaded; leased models are never evicted.
	async function trimLoadedModels(): Promise<void> {
		if (trimming || loadedModels.size <= MAX_LOADED_MODELS) {
			return;
		}

		trimming = true;

		try {
			const status = await engineAdapter.getStatus().catch(() => null);

			if (status === null || status.status !== 'ready') {
				return;
			}

			const loaded = new Set(status.loadedModelIds);

			for (const modelId of [...loadedModels.keys()]) {
				if (!loaded.has(modelId)) {
					loadedModels.delete(modelId);
				}
			}

			if (loaded.size <= MAX_LOADED_MODELS) {
				return;
			}

			const leased = usageCoordinator.leasedModelIds();
			const evictionCount = loaded.size - MAX_LOADED_MODELS;
			const evictable = [...loaded]
				.filter((modelId) => !leased.has(modelId))
				.sort((a, b) => (modelUsageOrder.get(a) ?? 0) - (modelUsageOrder.get(b) ?? 0));

			for (const modelId of evictable.slice(0, evictionCount)) {
				try {
					await engineAdapter.unloadModel({ modelId });
				} catch {
					continue;
				}

				modelUsageOrder.delete(modelId);
				loadedModels.delete(modelId);
			}
		} finally {
			trimming = false;
		}
	}

	// One event-loop turn after the adapter received the request: FIFO runtime messaging
	// puts this cancel on the wire after the translate request, so a cancellation that
	// raced ahead of the delivery is still applied by the worker.
	function scheduleCancelReissue(
		requestId: string,
		operation: ActiveTranslation,
		legRequestId: string,
	): void {
		setTimeout(() => {
			if (
				activeTranslations.get(requestId) !== operation ||
				!operation.cancelled ||
				operation.activeLegRequestId !== legRequestId
			) {
				return;
			}

			void engineAdapter
				.cancelTranslation({
					targetRequestId: legRequestId,
					reason: operation.cancelReason ?? 'user',
				})
				.catch(() => undefined);
		}, 0);
	}

	function identityLanguage(tag: string): string {
		return catalog.normalizeLanguage(tag) ?? normalizeLanguageTag(tag) ?? tag;
	}

	async function selectAvailableCandidate(
		candidates: readonly RouteCandidate[],
		operation: ActiveTranslation,
		requestId: string,
	): Promise<{ candidate: RouteCandidate; lease: ModelUsageLease }> {
		const attempts: CandidateAttempt[] = [];
		let lastMissing: MissingModel[] = [];
		let loadFailureAttempts: Array<Extract<CandidateAttempt, { status: 'load-failed' }>> = [];

		for (const candidate of candidates) {
			assertNotCancelled(operation, requestId);

			// The lease is taken before the installation check: a deletion that starts
			// between the check and the load would otherwise go unnoticed, and a model
			// deleted between acquire and check is detected by the check itself.
			const lease = await usageCoordinator.acquire(candidateModelIds(candidate));
			let selected = false;
			let retryNext = true;

			try {
				assertNotCancelled(operation, requestId);

				const checks = await Promise.all(
					candidateModelIds(candidate).map((modelId) => modelManager.checkModel(modelId)),
				);

				for (const check of checks) {
					if (!check.available) {
						loadedModels.delete(check.modelId);
					}
				}

				const unavailable = checks.filter(
					(check) => !check.available && check.status !== 'corrupted',
				);

				if (unavailable.length > 0) {
					lastMissing = checks
						.filter((check) => !check.available)
						.map((check) => {
							const missing: MissingModel = {
								modelId: check.modelId,
								status: check.status,
							};

							if (check.operationId !== undefined) {
								missing.operationId = check.operationId;
							}

							return missing;
						});
					attempts.push({ status: 'unavailable', candidate, missing: lastMissing });
					continue;
				}

				await ensureEngineReady();
				assertNotCancelled(operation, requestId);

				await loadCandidateModels(candidate, operation, requestId);
				selected = true;

				return { candidate, lease };
			} catch (error) {
				if (operation.cancelled) {
					throw requestCancelled(requestId);
				}

				const failure = loadFailure(error, candidateModelIds(candidate)[0] ?? '');
				attempts.push({ status: 'load-failed', candidate, error: failure });

				if (isMemoryLoadFailure(failure)) {
					retryNext = false;
					loadFailureAttempts = attempts.filter(isLoadFailureAttempt);
					break;
				}

				loadFailureAttempts = attempts.filter(isLoadFailureAttempt);
				retryNext = true;
			} finally {
				if (!selected) {
					lease.release();
				}

				if (!retryNext && !selected) {
					assertNotCancelled(operation, requestId);
				}
			}
		}

		assertNotCancelled(operation, requestId);

		if (loadFailureAttempts.length > 0) {
			throw aggregateLoadFailure(loadFailureAttempts);
		}

		throw createProtocolError(
			'MODEL_NOT_FOUND',
			'None of the candidate routes has all required models installed.',
			{
				details: {
					models: dedupeMissing(
						attempts.flatMap((attempt) =>
							attempt.status === 'unavailable' ? attempt.missing : [],
						),
					),
					attempts: attempts.map((attempt) => ({
						kind: attempt.candidate.kind,
						languages: candidateLanguages(attempt.candidate),
						modelIds: candidateModelIds(attempt.candidate),
					})),
				},
				retryable: false,
			},
		);
	}

	function aggregateLoadFailure(
		attempts: Array<Extract<CandidateAttempt, { status: 'load-failed' }>>,
	): ProtocolError {
		const memoryFailure = attempts.find((attempt) => isMemoryLoadFailure(attempt.error));
		const failedModels = attempts.map((attempt) => ({
			modelId: failedLoadModelId(attempt),
			reason: loadFailureReason(attempt.error),
		}));

		if (memoryFailure) {
			return createProtocolError('MODEL_LOAD_FAILED', memoryFailure.error.message, {
				details: {
					reason: 'insufficient-memory',
					models: failedModels,
				},
				retryable: false,
			});
		}

		return createProtocolError(
			'MODEL_LOAD_FAILED',
			'None of the candidate routes could load its models.',
			{
				details: {
					reason: 'candidate-load-failure',
					models: failedModels,
				},
				retryable: false,
			},
		);
	}

	function loadFailure(error: unknown, modelId: string): ProtocolError {
		if (isProtocolError(error)) {
			if (error.code === 'MODEL_LOAD_FAILED') {
				return error;
			}

			if (error.code === 'REQUEST_CANCELLED') {
				return error;
			}
		}

		const message = error instanceof Error ? error.message : String(error);
		const reason: LoadFailureReason = isMemoryMessage(message)
			? 'insufficient-memory'
			: /ENOENT|not found|missing/i.test(message)
				? 'missing-files'
				: 'initialization';

		return createProtocolError(
			'MODEL_LOAD_FAILED',
			`Failed to load model "${modelId}": ${message}`,
			{
				details: { modelId, reason },
				retryable: false,
			},
		);
	}

	function failedLoadModelId(
		attempt: Extract<CandidateAttempt, { status: 'load-failed' }>,
	): string {
		const details = attempt.error.details as { modelId?: string } | undefined;

		return details?.modelId ?? candidateModelIds(attempt.candidate)[0] ?? '';
	}

	function loadFailureReason(error: ProtocolError): LoadFailureReason {
		const reason = (error.details as { reason?: LoadFailureReason } | undefined)?.reason;

		if (reason !== undefined) {
			return reason;
		}

		return isMemoryMessage(error.message) ? 'insufficient-memory' : 'initialization';
	}

	function isMemoryLoadFailure(error: ProtocolError): boolean {
		return loadFailureReason(error) === 'insufficient-memory';
	}

	function isMemoryMessage(message: string): boolean {
		return /out of memory|insufficient memory|cannot enlarge memory|abort\(oom\)/i.test(message);
	}

	function isLoadFailureAttempt(
		attempt: CandidateAttempt,
	): attempt is Extract<CandidateAttempt, { status: 'load-failed' }> {
		return attempt.status === 'load-failed';
	}

	function dedupeMissing(models: MissingModel[]): MissingModel[] {
		const seen = new Set<string>();

		return models.filter((model) => {
			if (seen.has(model.modelId)) {
				return false;
			}

			seen.add(model.modelId);
			return true;
		});
	}

	function classifyTranslationFailure(error: unknown, requestId: string): ProtocolError {
		if (isProtocolError(error) && error.code === 'REQUEST_CANCELLED') {
			return error;
		}

		if (isProtocolError(error) && error.code === 'MODEL_LOAD_FAILED') {
			return error;
		}

		if (isProtocolError(error) && error.code === 'TRANSLATION_FAILED') {
			return error;
		}

		const message = error instanceof Error ? error.message : String(error);

		if (isMemoryMessage(message)) {
			return createProtocolError(
				'TRANSLATION_FAILED',
				`Translation "${requestId}" ran out of memory: ${message}`,
				{ details: { reason: 'insufficient-memory' }, retryable: false },
			);
		}

		return createProtocolError(
			'TRANSLATION_FAILED',
			`Translation "${requestId}" failed: ${message}`,
			{ details: { reason: 'engine-failure' }, retryable: true },
		);
	}

	function buildTranslationResult(
		translatedText: string,
		appliedCount: number,
		candidate: RouteCandidate,
		payload: TranslationStartPayload,
		snapshot: OverlaySnapshot,
	): TranslationResult {
		const result: TranslationResult = {
			translatedText,
			sourceLanguage: payload.sourceLanguage,
			targetLanguage: payload.targetLanguage,
			route: candidateRoute(candidate),
		};

		// The fingerprint is echoed only while rules were in play, so a request that ran without an
		// overlay keeps the exact wire shape the caches and the older builds already understand.
		if (snapshot.rules.length === 0 && snapshot.keepWords.length === 0) {
			return result;
		}

		return {
			...result,
			dictionaryFingerprint: snapshot.fingerprint,
			overlayAppliedCount: appliedCount,
			overlaySource: appliedCount > 0 ? 'engine+overlay' : 'engine',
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

		if (
			(operation.stage === 'leg1' || operation.stage === 'leg2') &&
			operation.activeLegRequestId !== undefined
		) {
			await engineAdapter
				.cancelTranslation({
					targetRequestId: operation.activeLegRequestId,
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
