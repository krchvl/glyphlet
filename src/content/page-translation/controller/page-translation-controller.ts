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
import { isProtocolError } from '@/shared/messaging';

import { isLanguageCompatible } from './language-compatibility';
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
};

export type PageTranslationSnapshot = {
	readonly state: PageTranslationState;
	readonly sourceLanguage: string | null;
	readonly targetLanguage: string | null;
	readonly counts: Readonly<Record<SegmentOutcome, number>>;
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
	restore: () => RestorationReport;
	stop: () => void;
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
	let lastError: { code: string; details?: unknown } | null = null;
	let lastRestorationReport: RestorationReport | null = null;

	const outcomeCounts: Record<SegmentOutcome, number> = {
		applied: 0,
		failed: 0,
		skipped: 0,
		deferred: 0,
	};

	const outcomes = new Map<string, SegmentOutcome>();

	const segmentsByContainer = new Map<Element, Set<string>>();
	const segmentsByTextNode = new Map<Text, Set<string>>();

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

	function snapshot(): PageTranslationSnapshot {
		return {
			state,
			sourceLanguage,
			targetLanguage,
			counts: { ...outcomeCounts },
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
		halted = false;
		lastError = null;
	}

	function translate(options: TranslateOptions): void {
		if (state === 'translating' || state === 'restoring') {
			return;
		}
		if (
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

		scheduler.cancelAll('user');
		registry.clear();
		segmentsByContainer.clear();
		segmentsByTextNode.clear();
		resetRunCounters();

		sourceLanguage = options.sourceLanguage;
		targetLanguage = options.targetLanguage;

		for (const segment of segmenter.segmentRoot(root)) {
			trackSegment(segment);
			dispatchOrCache(segment);
		}

		setState(pendingCount > 0 ? 'translating' : terminalState());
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

	function dispatchOrCache(segment: TranslationSegment): void {
		if (
			segment.lang !== null &&
			sourceLanguage &&
			!isLanguageCompatible(segment.lang, sourceLanguage)
		) {
			setOutcome(segment.segmentId, 'skipped');
			return;
		}

		if (!sourceLanguage || !targetLanguage) {
			return;
		}

		const cached = outputCache.get({
			sourceLanguage,
			targetLanguage,
			format: segment.input.format,
			payload: segmentPayload(segment),
		});

		if (cached) {
			const outcome = applyTranslation(segment, cached.translatedText);

			if (outcome !== undefined) {
				setOutcome(segment.segmentId, outcome.status === 'applied' ? 'applied' : 'failed');
			}

			return;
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
		};

		pendingCount += 1;
		scheduler.enqueue(context);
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

			return renderer.apply(current, output);
		});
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
						payload: context.text,
					},
					{ translatedText: result.translatedText, routeModelIds: result.route.modelIds },
				);
			}
		}

		evaluateCompletion();
	}

	function handleSettlementError(settlement: {
		requestId: string;
		subscribers: readonly DispatchContext[];
		result?: TranslationResult;
		error?: unknown;
	}): void {
		pendingCount -= settlement.subscribers.length;

		const cancelled = isErrorCode(settlement.error, 'REQUEST_CANCELLED');

		for (const context of settlement.subscribers) {
			if (isStaleContext(context)) {
				continue;
			}

			setOutcome(context.segmentId, cancelled ? 'deferred' : 'failed');
		}

		if (!halted && !cancelled && isRequestLevelError(settlement.error)) {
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

		evaluateCompletion();
	}

	function evaluateCompletion(): void {
		if (state !== 'translating' || pendingCount > 0) {
			return;
		}

		setState(terminalState());
	}

	function terminalState(): PageTranslationState {
		const unprocessed = outcomeCounts.failed + outcomeCounts.skipped + outcomeCounts.deferred;

		return unprocessed > 0 ? 'partially_translated' : 'translated';
	}
	function retry(): void {
		if (state !== 'translated' && state !== 'partially_translated' && state !== 'error') {
			return;
		}

		const retryable = [...outcomes.entries()]
			.filter(([, outcome]) => outcome === 'failed' || outcome === 'deferred')
			.map(([segmentId]) => registry.get(segmentId))
			.filter((segment): segment is TranslationSegment => segment !== undefined);

		if (retryable.length === 0) {
			return;
		}

		halted = false;
		lastError = null;

		for (const segment of retryable) {
			resetOutcome(segment.segmentId);
			trackSegment(segment);
			dispatchOrCache(segment);
		}

		setState(pendingCount > 0 ? 'translating' : terminalState());
	}

	function restore(): RestorationReport {
		acceptanceEpoch += 1;

		setState('restoring');
		scheduler.cancelAll('user');
		lastError = null;

		const report = mutationHandler.runOwnedDomOperation(() => renderer.restoreAll());
		lastRestorationReport = report;

		mutationHandler.stop();
		setState('idle');
		return report;
	}

	function stop(): void {
		if (state === 'restoring') {
			return;
		}

		// Applied content is kept: the cancel is an operation-level stop, and the
		// state must reflect that the page still holds translated segments.
		scheduler.cancelAll('user');
		acceptanceEpoch += 1;
		mutationHandler.stop();
		pendingCount = 0;
		lastError = null;

		if (renderer.hasAppliedContent()) {
			setState(terminalState());
		} else {
			setState('idle');
		}
	}

	function dispose(): void {
		stop();
		outputCache.clear();
	}

	function restorationReport(): RestorationReport | null {
		return lastRestorationReport;
	}

	function handleMutationBatch(batch: {
		changedTextNodes: readonly Text[];
		addedNodes: readonly Node[];
		removedNodes: readonly Node[];
	}): void {
		for (const node of batch.changedTextNodes) {
			handleTextChanged(node);
		}

		// Removals first: replacing a block reports its old nodes as removed and
		// its new nodes as added in one batch, and the dead segments must leave
		// the registry before the new region is tested for cleanliness.
		for (const node of batch.removedNodes) {
			handleNodeRemoved(node);
		}

		for (const node of batch.addedNodes) {
			handleNodeAdded(node);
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

	function rescanContainers(containers: ReadonlySet<Element>): void {
		const staleIds = new Set<string>();

		for (const container of containers) {
			if (!container.isConnected) {
				continue;
			}

			for (const segmentId of segmentsByContainer.get(container) ?? []) {
				staleIds.add(segmentId);
			}
		}

		for (const segmentId of staleIds) {
			registry.invalidate(segmentId);
			scheduler.cancelSegment(segmentId, 'superseded');
		}

		forgetSegments(staleIds);

		for (const container of containers) {
			if (!container.isConnected || renderer.isRendererManagedNode(container)) {
				continue;
			}

			for (const segment of segmenter.segmentRoot(container)) {
				trackSegment(segment);
				dispatchOrCache(segment);
			}
		}

		if (pendingCount > 0 && (state === 'translated' || state === 'partially_translated')) {
			setState('translating');
		}
	}

	function handleNodeAdded(node: Node): void {
		if (!node.isConnected || renderer.isRendererManagedNode(node)) {
			return;
		}

		// An added element carries its own new subtree; added text belongs to
		// the enclosing block.
		const region = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;

		if (!region || renderer.isRendererManagedNode(region)) {
			return;
		}

		if (!isRegionClean(region)) {
			return;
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

	function* iterateSubtree(region: Element): Iterable<Node> {
		yield region;

		for (const child of region.children) {
			yield* iterateSubtree(child);
		}
	}

	function handleNodeRemoved(node: Node): void {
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
			scheduler.cancelSegment(segmentId, 'superseded');
			renderer.discardSegment(segmentId);
		}

		forgetSegments(affected);
	}

	function handleUrlChange(): void {
		const wasActive =
			state === 'translating' || state === 'translated' || state === 'partially_translated';

		acceptanceEpoch += 1;
		documentGeneration += 1;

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
		restore,
		stop,
		dispose,
		snapshot,
		restorationReport,
	};
}
