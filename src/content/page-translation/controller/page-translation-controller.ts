import type { Segmenter, TranslationSegment } from '../segmenter';
import type { SegmentRegistry } from '../segment-registry';
import type { SegmentRenderer } from '../renderer/renderer';
import type { RenderOutcome, SegmentOutput } from '../renderer/renderer-types';
import type { RestorationReport } from '../renderer/restoration';
import type {
	TranslationCancelReason,
	TranslationResult,
	TranslationStartPayload,
} from '@/shared/messaging';
import { isProtocolError, NO_DICTIONARY_RULES_FINGERPRINT } from '@/shared/messaging';

import { resolveElementLanguage } from '../dom-discovery';
import { isLanguageCompatible } from './language-compatibility';
import { buildFallbackSegments } from '../fallback-split';
import { createMutationHandler } from './mutation-handler';
import type { MutationObserverLike } from './mutation-handler';
import { createTranslationScheduler } from './translation-scheduler';
import type { DispatchContext, SchedulerOptions } from './translation-scheduler';
import type { OutputCache } from './output-cache';

export type PageTranslationState =
	| 'idle'
	| 'detecting'
	| 'translating'
	| 'translated'
	| 'partially_translated'
	| 'restoring'
	| 'error';

export type SegmentOutcome = 'applied' | 'failed' | 'skipped' | 'deferred';

export type TranslateOptions = {
	sourceLanguage: string;
	targetLanguage: string;
	// Which dictionary rules the background is running for this run. Absent means it does not say, and
	// the page keeps the version its last settled result reported.
	dictionaryFingerprint?: string;
};

export type PageTranslationSnapshot = {
	readonly state: PageTranslationState;
	readonly sourceLanguage: string | null;
	readonly targetLanguage: string | null;
	readonly counts: Readonly<Record<SegmentOutcome, number>>;
	readonly progress: {
		readonly completed: number;
		readonly total: number;
		readonly percentage: number;
	} | null;
	readonly hasAppliedContent: boolean;
	readonly hasRestorationConflicts: boolean;
	readonly error: { code: string; details?: unknown } | null;
};

export type PageTranslationControllerDependencies = {
	root: Element;
	view: Window;
	MutationObserver: MutationObserverLike;
	segmenter: Segmenter;
	registry: SegmentRegistry;
	renderer: SegmentRenderer;
	outputCache: OutputCache;
	sendTranslation: (
		requestId: string,
		payload: TranslationStartPayload,
	) => Promise<TranslationResult>;
	cancelTranslation: (targetRequestId: string, reason: TranslationCancelReason) => Promise<void>;
	schedulerOptions?: SchedulerOptions;
};

export type PageTranslationController = {
	translate: (options: TranslateOptions) => void;
	retry: () => void;
	// Re-applies the current run under changed exclusion rules: the applied page
	// is restored and translated again with the same pair.
	refreshExclusions: () => void;
	restore: () => RestorationReport;
	stop: () => void;
	cancel: () => void;
	dispose: () => void;
	snapshot: () => PageTranslationSnapshot;
	restorationReport: () => RestorationReport | null;
};

const REQUEST_LEVEL_ERROR_CODES = new Set([
	'MODEL_NOT_FOUND',
	'UNSUPPORTED_ROUTE',
	'UNSUPPORTED_LANGUAGE_PAIR',
	'TRANSPORT_ERROR',
	'REQUEST_TIMEOUT',
	'REQUEST_CANCELLED',
	'RESOURCE_UNAVAILABLE',
	'INTERNAL_ERROR',
	'ENGINE_NOT_READY',
	'ENGINE_INITIALIZATION_FAILED',
	'ENGINE_DISPOSED',
	'MODEL_LOAD_FAILED',
	'UNSUPPORTED_RUNTIME',
	'QUEUE_FULL',
]);

export function createPageTranslationController(
	dependencies: PageTranslationControllerDependencies,
): PageTranslationController {
	const { root, view, segmenter, registry, renderer, outputCache } = dependencies;

	let state: PageTranslationState = 'idle';
	let sourceLanguage: string | null = null;
	let targetLanguage: string | null = null;
	let acceptanceEpoch = 0;
	let documentGeneration = 0;
	let pendingCount = 0;
	let halted = false;
	let translationEnabled = false;
	let lastError: { code: string; details?: unknown } | null = null;
	let lastRestorationReport: RestorationReport | null = null;

	// The dictionary version the stored outputs belong to. It starts at the no-rules value so a page
	// translated without an overlay keys exactly as it did before the overlay existed, and two
	// channels correct it: the version the start of a run carries and the version each settled result
	// echoes.
	let dictionaryFingerprint = NO_DICTIONARY_RULES_FINGERPRINT;

	const outcomeCounts: Record<SegmentOutcome, number> = {
		applied: 0,
		failed: 0,
		skipped: 0,
		deferred: 0,
	};

	const outcomes = new Map<string, SegmentOutcome>();

	const segmentsByContainer = new Map<Element, Set<string>>();
	const segmentsByTextNode = new Map<Text, Set<string>>();

	// Segments the scheduler rejected because its queue limits were reached.
	// The scheduler never drops on overflow, so the controller retains these
	// and re-offers them as dispatched operations settle. Entries hold the
	// segment reference itself; the registry keeps the payload data alive.
	let pendingPool: TranslationSegment[] = [];

	// Hidden text-bearing elements reported by discovery. A navigation dropdown
	// or a drawer is usually server-rendered hidden and revealed later through
	// a class or aria change on an ancestor, so each tracked element is
	// re-checked on attribute mutations and re-scanned by itself once visible.
	// The mutation handler owns the tracking set and its cap; the controller
	// only forwards reports so the set survives restore and retranslation
	// cycles without stale duplicates.
	function watchHiddenElement(element: Element): void {
		mutationHandler.trackHiddenElements([element]);
	}

	const scheduler = createTranslationScheduler(
		{
			sendTranslation: dependencies.sendTranslation,
			cancelTranslation: dependencies.cancelTranslation,
		},
		{
			onSettled: handleSettlement,
			onDropped: handleDropped,
		},
		dependencies.schedulerOptions,
	);

	const mutationHandler = createMutationHandler({
		root,
		view,
		MutationObserver: dependencies.MutationObserver,
		renderer,
		callbacks: {
			onBatch: handleMutationBatch,
			onUrlChange: handleUrlChange,
		},
	});

	function progressSnapshot(): PageTranslationSnapshot['progress'] {
		const completed =
			outcomeCounts.applied + outcomeCounts.failed + outcomeCounts.skipped + outcomeCounts.deferred;
		const outstanding = Math.max(0, pendingCount) + pendingPool.length;
		const total = completed + outstanding;

		if (total === 0) {
			return null;
		}

		return {
			completed,
			total,
			percentage: Math.min(100, Math.round((completed / total) * 100)),
		};
	}

	function snapshot(): PageTranslationSnapshot {
		return {
			state,
			sourceLanguage,
			targetLanguage,
			counts: { ...outcomeCounts },
			progress: progressSnapshot(),
			hasAppliedContent: renderer.hasAppliedContent(),
			hasRestorationConflicts: renderer.hasRestorationConflicts(),
			error: lastError,
		};
	}

	function setState(next: PageTranslationState): void {
		state = next;
	}

	function resetOutcome(segmentId: string): void {
		const previous = outcomes.get(segmentId);

		if (previous !== undefined) {
			outcomeCounts[previous] -= 1;
			outcomes.delete(segmentId);
		}
	}

	function setOutcome(segmentId: string, outcome: SegmentOutcome): void {
		resetOutcome(segmentId);
		outcomes.set(segmentId, outcome);
		outcomeCounts[outcome] += 1;
	}

	function trackSegment(segment: TranslationSegment): void {
		registry.add(segment);

		const byContainer = segmentsByContainer.get(segment.rootContainer) ?? new Set();
		byContainer.add(segment.segmentId);
		segmentsByContainer.set(segment.rootContainer, byContainer);

		for (const range of segment.snapshot.textRanges) {
			const byNode = segmentsByTextNode.get(range.node) ?? new Set();
			byNode.add(segment.segmentId);
			segmentsByTextNode.set(range.node, byNode);
		}
	}

	function forgetSegments(segmentIds: Iterable<string>): void {
		for (const segmentId of segmentIds) {
			if (registry.get(segmentId) !== undefined) {
				registry.delete(segmentId);
				resetOutcome(segmentId);
			}
		}

		pendingPool = pendingPool.filter((segment) => registry.get(segment.segmentId) === segment);
		pruneIndexes();
	}

	function pruneIndexes(): void {
		for (const [container, segmentIds] of [...segmentsByContainer]) {
			const live = [...segmentIds].filter((segmentId) => registry.get(segmentId) !== undefined);

			if (live.length === 0) {
				segmentsByContainer.delete(container);
			} else {
				segmentsByContainer.set(container, new Set(live));
			}
		}

		for (const [node, segmentIds] of [...segmentsByTextNode]) {
			const live = [...segmentIds].filter((segmentId) => registry.get(segmentId) !== undefined);

			if (live.length === 0) {
				segmentsByTextNode.delete(node);
			} else {
				segmentsByTextNode.set(node, new Set(live));
			}
		}
	}

	function resetRunCounters(): void {
		outcomes.clear();
		outcomeCounts.applied = 0;
		outcomeCounts.failed = 0;
		outcomeCounts.skipped = 0;
		outcomeCounts.deferred = 0;
		pendingCount = 0;
		pendingPool.length = 0;
		halted = false;
		lastError = null;
	}

	// Outputs stored under another version are unreachable through the current key anyway, so a
	// change drops them instead of leaving stale text holding the cache budget.
	function adoptDictionaryFingerprint(fingerprint: string): void {
		if (fingerprint === dictionaryFingerprint) {
			return;
		}

		dictionaryFingerprint = fingerprint;
		outputCache.clear();
	}

	function translate(options: TranslateOptions): void {
		startRun(options, false);
	}

	function startRun(options: TranslateOptions, restart: boolean): void {
		translationEnabled = true;
		// Taken before any early return: an already translated page still has to learn that the rules
		// behind its cached outputs changed, so a later run re-requests instead of replaying them.
		if (options.dictionaryFingerprint !== undefined) {
			adoptDictionaryFingerprint(options.dictionaryFingerprint);
		}

		if (state === 'restoring') {
			return;
		}

		if (!restart && state === 'translating' && isSameLanguagePair(options)) {
			return;
		}

		if (
			!restart &&
			(state === 'translated' || state === 'partially_translated') &&
			isSameLanguagePair(options)
		) {
			if (state === 'partially_translated') {
				retry();
			}

			return;
		}

		if (renderer.hasAppliedContent()) {
			restore();
		}

		// The pool is cleared before the cancellation wave: dropping queued
		// entries re-enters pumpPending through handleDropped, and pooled
		// segments from the old run must not refill the queue.
		pendingPool.length = 0;
		scheduler.cancelAll('user');
		registry.clear();
		segmentsByContainer.clear();
		segmentsByTextNode.clear();
		resetRunCounters();
		translationEnabled = true;

		sourceLanguage = options.sourceLanguage;
		targetLanguage = options.targetLanguage;

		for (const segment of segmenter.segmentRoot(root, {
			onConflictedRun: countConflictedRun,
			onHiddenElement: watchHiddenElement,
		})) {
			trackSegment(segment);
			dispatchSegment(segment);
		}

		setState(pendingCount > 0 || pendingPool.length > 0 ? 'translating' : terminalState());
		mutationHandler.start();
	}

	function isSameLanguagePair(options: TranslateOptions): boolean {
		return (
			sourceLanguage !== null &&
			targetLanguage !== null &&
			options.sourceLanguage.toLowerCase() === sourceLanguage.toLowerCase() &&
			options.targetLanguage.toLowerCase() === targetLanguage.toLowerCase()
		);
	}

	function segmentPayload(segment: TranslationSegment): string {
		return segment.input.format === 'text' ? segment.input.text : segment.input.html;
	}

	function dispatchSegment(segment: TranslationSegment): void {
		if (dispatchOrCache(segment) === 'deferred-full') {
			pendingPool.push(segment);
		}
	}

	// Runs excluded by discovery conflicts never produce segments, so they have
	// no per-segment outcome; they are counted per scan. A rescanned container
	// with conflicted runs may therefore count them more than once.
	function countConflictedRun(): void {
		outcomeCounts.skipped += 1;
	}

	// Offers one segment to the output cache or the scheduler. `'deferred-full'`
	// means the scheduler queue limits were reached: nothing was stored and the
	// caller owns the segment until it is re-offered through pumpPending.
	function dispatchOrCache(segment: TranslationSegment): 'accepted' | 'deferred-full' {
		if (!translationEnabled) return 'accepted';

		if (
			segment.lang !== null &&
			sourceLanguage &&
			!isLanguageCompatible(segment.lang, sourceLanguage)
		) {
			setOutcome(segment.segmentId, 'skipped');
			return 'accepted';
		}

		if (!sourceLanguage || !targetLanguage) {
			return 'accepted';
		}

		const cached = outputCache.get({
			sourceLanguage,
			targetLanguage,
			format: segment.input.format,
			dictionaryFingerprint,
			payload: segmentPayload(segment),
		});

		if (cached) {
			const outcome = applyTranslation(segment, cached.translatedText);

			if (outcome !== undefined) {
				setOutcome(segment.segmentId, outcome.status === 'applied' ? 'applied' : 'failed');
			}

			return 'accepted';
		}

		const context: DispatchContext = {
			segmentId: segment.segmentId,
			segmentGeneration: segment.generation,
			documentGeneration,
			epoch: acceptanceEpoch,
			sourceLanguage,
			targetLanguage,
			format: segment.input.format,
			text: segmentPayload(segment),
			priority: 'document',
			dictionaryFingerprint,
		};

		if (!scheduler.enqueue(context)) {
			return 'deferred-full';
		}

		pendingCount += 1;
		return 'accepted';
	}

	// Re-offers pooled segments once the scheduler queue has room. Each entry is
	// re-validated against the registry first: invalidation replaces the stored
	// segment object, so a pooled reference that no longer matches identity was
	// superseded or deleted and must not be dispatched.
	function pumpPending(): void {
		if (halted) {
			return;
		}

		while (pendingPool.length > 0) {
			const segment = pendingPool[0]!;

			if (registry.get(segment.segmentId) !== segment) {
				pendingPool.shift();
				continue;
			}

			if (dispatchOrCache(segment) === 'deferred-full') {
				return;
			}

			if (pendingPool[0] === segment) {
				pendingPool.shift();
			}
		}
	}

	// Applies a result inside an owned operation and re-validates the
	// acceptance state immediately before the DOM write: the operation's flush
	// may detect an SPA navigation that invalidates the epoch, rebuilds the
	// registry and re-translates the page. `undefined` means the result was
	// invalidated by such a transition and the caller must not account for it.
	function applyTranslation(
		segment: TranslationSegment,
		translatedText: string,
	): RenderOutcome | undefined {
		const output: SegmentOutput =
			segment.input.format === 'text'
				? { format: 'text', text: translatedText }
				: { format: 'html', html: translatedText };

		const epoch = acceptanceEpoch;
		const documentGenerationAtDispatch = documentGeneration;

		return mutationHandler.runOwnedDomOperation(() => {
			if (acceptanceEpoch !== epoch || documentGeneration !== documentGenerationAtDispatch) {
				return undefined;
			}

			const current = registry.get(segment.segmentId);

			if (!current || current.generation !== segment.generation) {
				return undefined;
			}

			if (isSegmentLanguageStale(segment)) {
				return {
					status: 'rejected',
					reason: 'stale-source',
					detail: 'Segment language metadata changed since segmentation.',
				};
			}

			return renderer.apply(current, output);
		});
	}

	function isSegmentLanguageStale(segment: TranslationSegment): boolean {
		const firstRange = segment.snapshot.textRanges[0];
		const anchor = firstRange?.node.parentElement ?? segment.rootContainer;
		const current = resolveElementLanguage(anchor);

		if (current === null && segment.lang === null) {
			return false;
		}

		if (current === null || segment.lang === null) {
			return true;
		}

		return current.toLowerCase() !== segment.lang.toLowerCase();
	}

	function handleSettlement(settlement: {
		requestId: string;
		subscribers: readonly DispatchContext[];
		result?: TranslationResult;
		error?: unknown;
	}): void {
		if (settlement.error !== undefined || settlement.result === undefined) {
			handleSettlementError(settlement);
			return;
		}

		const result = settlement.result;

		const resultFingerprint = result.dictionaryFingerprint ?? NO_DICTIONARY_RULES_FINGERPRINT;

		// Deducted before the loop: a subscriber's owned operation may run a
		// navigation transition that resets the counters and starts a new run,
		// and the remaining subscribers of the old settlement must not
		// decrement the new run's accounting.
		pendingCount -= settlement.subscribers.length;

		for (const context of settlement.subscribers) {
			if (isStaleContext(context)) {
				continue;
			}

			const segment = registry.get(context.segmentId);

			if (!segment || segment.generation !== context.segmentGeneration) {
				continue;
			}

			const outcome = applyTranslation(segment, result.translatedText);

			if (outcome === undefined) {
				continue;
			}

			adoptDictionaryFingerprint(resultFingerprint);

			if (
				outcome.status === 'rejected' &&
				outcome.reason === 'unstable-markers' &&
				retryWithFallback(segment)
			) {
				continue;
			}

			setOutcome(context.segmentId, outcome.status === 'applied' ? 'applied' : 'failed');

			// Only applied results enter the cache: a renderer rejection must
			// stay retryable through a fresh request instead of being replayed
			// from the cache.
			if (outcome.status === 'applied') {
				outputCache.set(
					{
						sourceLanguage: context.sourceLanguage,
						targetLanguage: context.targetLanguage,
						format: context.format,
						dictionaryFingerprint: resultFingerprint,
						payload: context.text,
					},
					{ translatedText: result.translatedText, routeModelIds: result.route.modelIds },
				);
			}
		}

		pumpPending();
		evaluateCompletion();
	}

	function retryWithFallback(segment: TranslationSegment): boolean {
		if (isSegmentLanguageStale(segment)) {
			return false;
		}

		const fallbackSegments = buildFallbackSegments(segment);

		if (
			fallbackSegments.length === 0 ||
			fallbackSegments.some(
				(child) => child.snapshot.inlineElements.length >= segment.snapshot.inlineElements.length,
			)
		) {
			return false;
		}

		forgetSegments([segment.segmentId]);

		for (const fallbackSegment of fallbackSegments) {
			trackSegment(fallbackSegment);
			dispatchSegment(fallbackSegment);
		}

		return true;
	}

	function handleSettlementError(settlement: {
		requestId: string;
		subscribers: readonly DispatchContext[];
		result?: TranslationResult;
		error?: unknown;
	}): void {
		pendingCount -= settlement.subscribers.length;

		const cancelled = isErrorCode(settlement.error, 'REQUEST_CANCELLED');
		const htmlStructureError =
			isProtocolError(settlement.error) &&
			settlement.error.code === 'TRANSLATION_FAILED' &&
			typeof settlement.error.details === 'object' &&
			settlement.error.details !== null &&
			'reason' in settlement.error.details &&
			settlement.error.details.reason === 'html-structure';
		const hasLiveSubscribers = settlement.subscribers.some((context) => !isStaleContext(context));

		for (const context of settlement.subscribers) {
			if (isStaleContext(context)) {
				continue;
			}

			const segment = registry.get(context.segmentId);

			if (!segment || segment.generation !== context.segmentGeneration) {
				continue;
			}

			if (htmlStructureError && retryWithFallback(segment)) {
				continue;
			}

			setOutcome(context.segmentId, cancelled ? 'deferred' : 'failed');
		}

		if (!halted && !cancelled && hasLiveSubscribers && isRequestLevelError(settlement.error)) {
			halted = true;
			setState('error');
			lastError = isProtocolError(settlement.error)
				? {
						code: settlement.error.code,
						...(settlement.error.details !== undefined
							? { details: settlement.error.details }
							: {}),
					}
				: null;
			scheduler.cancelAll('superseded');
		}

		pumpPending();
		evaluateCompletion();
	}

	function isErrorCode(error: unknown, code: string): boolean {
		return isProtocolError(error) && error.code === code;
	}

	function isRequestLevelError(error: unknown): boolean {
		return isProtocolError(error) && REQUEST_LEVEL_ERROR_CODES.has(error.code);
	}
	function isStaleContext(context: DispatchContext): boolean {
		if (context.epoch !== acceptanceEpoch || context.documentGeneration !== documentGeneration) {
			return true;
		}

		if (
			sourceLanguage === null ||
			targetLanguage === null ||
			sourceLanguage.toLowerCase() !== context.sourceLanguage.toLowerCase() ||
			targetLanguage.toLowerCase() !== context.targetLanguage.toLowerCase()
		) {
			return true;
		}

		return false;
	}

	function handleDropped(contexts: readonly DispatchContext[]): void {
		pendingCount -= contexts.length;

		for (const context of contexts) {
			if (isStaleContext(context)) {
				continue;
			}
			const segment = registry.get(context.segmentId);

			if (segment && segment.generation === context.segmentGeneration) {
				setOutcome(context.segmentId, 'deferred');
			}
		}

		pumpPending();
		evaluateCompletion();
	}

	function evaluateCompletion(): void {
		if (state !== 'translating' || pendingCount > 0 || pendingPool.length > 0) {
			return;
		}

		setState(terminalState());
	}

	function terminalState(): PageTranslationState {
		const unprocessed = outcomeCounts.failed + outcomeCounts.skipped + outcomeCounts.deferred;

		return unprocessed > 0 ? 'partially_translated' : 'translated';
	}
	function retry(): void {
		translationEnabled = true;
		if (state !== 'translated' && state !== 'partially_translated' && state !== 'error') {
			return;
		}

		const retryable = [...outcomes.entries()]
			.filter(([, outcome]) => outcome === 'failed' || outcome === 'deferred')
			.map(([segmentId]) => registry.get(segmentId))
			.filter((segment): segment is TranslationSegment => segment !== undefined);

		// Pooled segments carry no outcome: they were never dispatched, only
		// held back by the queue limits. A retry must re-offer them together
		// with the failed work instead of relying on a later settlement to
		// pump the pool.
		if (retryable.length === 0 && pendingPool.length === 0) {
			return;
		}

		halted = false;
		lastError = null;

		for (const segment of retryable) {
			resetOutcome(segment.segmentId);
			trackSegment(segment);
			dispatchSegment(segment);
		}

		pumpPending();

		setState(pendingCount > 0 || pendingPool.length > 0 ? 'translating' : terminalState());
	}

	function restore(): RestorationReport {
		translationEnabled = false;
		acceptanceEpoch += 1;

		setState('restoring');
		pendingPool.length = 0;
		scheduler.cancelAll('user');
		lastError = null;

		const report = mutationHandler.runOwnedDomOperation(() => renderer.restoreAll());
		lastRestorationReport = report;

		mutationHandler.stop();
		setState('idle');
		return report;
	}

	function refreshExclusions(): void {
		if (state === 'restoring' || sourceLanguage === null || targetLanguage === null) {
			return;
		}

		const pair = { sourceLanguage, targetLanguage };

		// A stopped run stays stopped: the applied output is restored so no
		// translated text remains inside a region the user just excluded, but
		// nothing is translated again behind the user's Cancel.
		if (!translationEnabled) {
			if (renderer.hasAppliedContent()) {
				restore();
			}

			return;
		}

		// The pair is unchanged, so the cache stays valid and blocks whose text
		// the new exclusions do not touch are served from it. A conflicted
		// restoration keeps its region under the previous output; the fresh scan
		// leaves that region alone like any other renderer-managed content.
		startRun(pair, true);
	}

	function stop(): void {
		if (state === 'restoring') {
			return;
		}

		// Applied content is kept: the cancel is an operation-level stop, and the
		// state must reflect that the page still holds translated segments.
		for (const segment of pendingPool.splice(0)) {
			if (registry.get(segment.segmentId) === segment) {
				setOutcome(segment.segmentId, 'deferred');
			}
		}

		scheduler.cancelAll('user');
		acceptanceEpoch += 1;
		pendingCount = 0;
		lastError = null;

		if (renderer.hasAppliedContent()) {
			// The translation still owns the applied DOM: navigation and mutation
			// tracking must keep running until a restore or disposal, so a later
			// SPA transition restores the original content instead of leaking
			// translated text into the new page state (page-translation.md §13.1).
			setState(terminalState());
		} else {
			mutationHandler.stop();
			setState('idle');
		}
	}

	function cancel(): void {
		translationEnabled = false;
		stop();
	}

	function dispose(): void {
		stop();
		mutationHandler.stop();
		outputCache.clear();
	}

	function restorationReport(): RestorationReport | null {
		return lastRestorationReport;
	}

	function handleMutationBatch(batch: {
		changedTextNodes: readonly Text[];
		addedNodes: readonly Node[];
		removedNodes: readonly Node[];
		visibilityChangedContainers: readonly Element[];
		revealedContainers: readonly Element[];
		languageChangedContainers: readonly Element[];
	}): void {
		for (const node of batch.changedTextNodes) {
			handleTextChanged(node);
		}

		// Removals first: replacing a block reports its old nodes as removed and
		// its new nodes as added in one batch, and the dead segments must leave
		// the registry before the new region is tested for cleanliness.
		const survivingContainers = new Set<Element>();

		for (const node of batch.removedNodes) {
			handleNodeRemoved(node, survivingContainers);
		}

		if (survivingContainers.size > 0) {
			rescanContainers(survivingContainers);
		}

		for (const node of batch.addedNodes) {
			handleNodeAdded(node);
		}

		// A container can arrive through both channels in one batch: the reveal
		// flips the element's own visibility and releases it from the hidden
		// watch. The revealed rescan supersedes the plain one, because the plain
		// rescan invalidates the region's segments before the revealed rescan
		// could restore their applied content.
		if (batch.visibilityChangedContainers.length > 0 || batch.revealedContainers.length > 0) {
			const revealed = new Set(batch.revealedContainers);
			const visibilityChanged = batch.visibilityChangedContainers.filter(
				(container) => !revealed.has(container),
			);

			if (visibilityChanged.length > 0) {
				rescanContainers(new Set(visibilityChanged));
			}

			if (revealed.size > 0) {
				rescanContainers(revealed, { revealed: true });
			}
		}

		if (batch.languageChangedContainers.length > 0) {
			rescanContainers(new Set(batch.languageChangedContainers), { includeDescendants: true });
		}
	}

	function handleTextChanged(node: Text): void {
		if (renderer.isRendererManagedNode(node)) {
			return;
		}

		const affected = segmentsByTextNode.get(node);

		if (!affected || affected.size === 0) {
			return;
		}

		const containers = new Set<Element>();

		for (const segmentId of [...affected]) {
			const segment = registry.get(segmentId);

			if (segment) {
				containers.add(segment.rootContainer);
			}
		}

		rescanContainers(containers);
	}

	function rescanContainers(
		containers: ReadonlySet<Element>,
		options: { revealed?: boolean; includeDescendants?: boolean } = {},
	): void {
		if (!translationEnabled) return;

		const staleIds = new Set<string>();
		const targets = new Set<Element>();

		for (const container of containers) {
			if (!container.isConnected) {
				continue;
			}

			targets.add(container);

			if (options.includeDescendants !== true) {
				for (const segmentId of segmentsByContainer.get(container) ?? []) {
					staleIds.add(segmentId);
				}

				continue;
			}

			// A language change on an ancestor invalidates every segment whose
			// container lies inside the mutated element: their language metadata
			// is stale even though the DOM itself did not change. Blocks with
			// applied content stay blocked by the region check below.
			for (const candidate of segmentsByContainer.keys()) {
				if (candidate !== container && !container.contains(candidate)) {
					continue;
				}

				targets.add(candidate);

				for (const segmentId of segmentsByContainer.get(candidate) ?? []) {
					staleIds.add(segmentId);
				}
			}
		}

		for (const segmentId of staleIds) {
			registry.invalidate(segmentId);
			scheduler.cancelSegment(segmentId, 'superseded');
		}

		forgetSegments(staleIds);

		for (const container of targets) {
			// The region check is conservative on purpose: a container holding
			// renderer-managed content (applied chunks, rebuilt structure) must
			// not be re-segmented, because the scan would snapshot rebuilt DOM
			// and produce snapshots the renderer can never map back.
			if (!container.isConnected) {
				continue;
			}

			if (options.revealed === true) {
				// A revealed region may intersect the applied content of the
				// segments that were just invalidated (a hidden inline revealed
				// inside an already translated block). Those transactions are the
				// only renderer records the region can own, so restoring them
				// returns the region to its original DOM and makes a fresh
				// segmentation valid again.
				const restored = restoreRegionSegments(staleIds);

				if (!restored || !isRevealedRegionClean(container)) {
					continue;
				}
			} else if (!isRegionClean(container)) {
				continue;
			}

			for (const segment of segmenter.segmentRoot(container, {
				onConflictedRun: countConflictedRun,
				onHiddenElement: watchHiddenElement,
			})) {
				trackSegment(segment);
				dispatchSegment(segment);
			}
		}

		if (state === 'translating' || state === 'translated' || state === 'partially_translated') {
			setState(pendingCount > 0 || pendingPool.length > 0 ? 'translating' : terminalState());
		}
	}

	function handleNodeAdded(node: Node): void {
		if (!node.isConnected || renderer.isRendererManagedNode(node)) {
			return;
		}

		let region = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;

		if (!region || renderer.isRendererManagedNode(region)) {
			return;
		}

		let enclosingContainer: Element | null = null;

		for (const container of segmentsByContainer.keys()) {
			if (
				container.contains(region) &&
				(enclosingContainer === null || enclosingContainer.contains(container))
			) {
				enclosingContainer = container;
			}
		}

		region = enclosingContainer ?? region;

		for (const candidate of iterateSubtree(region)) {
			if (renderer.isRendererManagedNode(candidate)) {
				return;
			}
		}

		rescanContainers(new Set([region]));
	}

	function isRegionClean(region: Element): boolean {
		for (const node of iterateSubtree(region)) {
			if (renderer.isRendererManagedNode(node)) {
				return false;
			}
		}

		for (const [container, segmentIds] of segmentsByContainer) {
			if (!region.contains(container) && !container.contains(region)) {
				continue;
			}

			for (const segmentId of segmentIds) {
				if (registry.get(segmentId) !== undefined) {
					return false;
				}
			}
		}

		for (const [node, segmentIds] of segmentsByTextNode) {
			if (!region.contains(node)) {
				continue;
			}

			for (const segmentId of segmentIds) {
				if (registry.get(segmentId) !== undefined) {
					return false;
				}
			}
		}

		return true;
	}

	// Restores the invalidated segments inside a revealed region. A conflicting
	// or discarded restoration leaves renderer records behind, so the region
	// stays blocked and the caller must not re-segment it.
	function restoreRegionSegments(staleIds: ReadonlySet<string>): boolean {
		let clean = true;

		mutationHandler.runOwnedDomOperation(() => {
			for (const segmentId of staleIds) {
				const report = renderer.restoreSegment(segmentId);

				if (report.status !== 'restored' && report.status !== 'not-applied') {
					clean = false;
				}
			}
		});

		return clean;
	}

	// A revealed tracked element was hidden during every earlier scan, so no
	// live segment can cover its text: ancestor containers that merely enclose
	// the region (a translated nav item enclosing its dropdown) do not overlap
	// the revealed content and must not block the rescan. Only managed nodes
	// and live segments actually inside the region stay blocking.
	function isRevealedRegionClean(region: Element): boolean {
		for (const node of iterateSubtree(region)) {
			if (renderer.isRendererManagedNode(node)) {
				return false;
			}
		}

		for (const [container, segmentIds] of segmentsByContainer) {
			if (!region.contains(container)) {
				continue;
			}

			for (const segmentId of segmentIds) {
				if (registry.get(segmentId) !== undefined) {
					return false;
				}
			}
		}

		for (const [node, segmentIds] of segmentsByTextNode) {
			if (!region.contains(node)) {
				continue;
			}

			for (const segmentId of segmentIds) {
				if (registry.get(segmentId) !== undefined) {
					return false;
				}
			}
		}

		return true;
	}

	function* iterateSubtree(region: Element): Iterable<Node> {
		yield region;

		const walker = region.ownerDocument.createTreeWalker(
			region,
			NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
		);

		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			yield node;
		}
	}

	function handleNodeRemoved(node: Node, survivingContainers: Set<Element>): void {
		if (node.isConnected) {
			return;
		}

		const affected = new Set<string>();

		if (node.nodeType === Node.ELEMENT_NODE) {
			for (const [container, segmentIds] of segmentsByContainer) {
				if (container === node || node.contains(container)) {
					for (const segmentId of segmentIds) {
						affected.add(segmentId);
					}
				}
			}
		}

		for (const [textNode, segmentIds] of segmentsByTextNode) {
			if (node.contains(textNode) || textNode === node) {
				for (const segmentId of segmentIds) {
					affected.add(segmentId);
				}
			}
		}

		if (affected.size === 0) {
			return;
		}

		for (const segmentId of affected) {
			const segment = registry.get(segmentId);

			if (segment?.rootContainer.isConnected && outcomes.get(segmentId) !== 'applied') {
				survivingContainers.add(segment.rootContainer);
			}

			scheduler.cancelSegment(segmentId, 'superseded');
			renderer.discardSegment(segmentId);
		}

		forgetSegments(affected);
	}

	function handleUrlChange(): void {
		const wasActive = translationEnabled;

		acceptanceEpoch += 1;
		documentGeneration += 1;

		pendingPool.length = 0;
		scheduler.cancelAll('navigation');
		mutationHandler.runOwnedDomOperation(() => renderer.restoreAll());
		mutationHandler.stop();

		registry.clear();
		segmentsByContainer.clear();
		segmentsByTextNode.clear();
		resetRunCounters();
		setState('idle');

		if (wasActive && sourceLanguage && targetLanguage) {
			translate({ sourceLanguage, targetLanguage });
		}
	}

	return {
		translate,
		retry,
		refreshExclusions,
		restore,
		stop,
		cancel,
		dispose,
		snapshot,
		restorationReport,
	};
}
