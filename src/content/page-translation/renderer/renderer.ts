import type { WindowLike } from 'dompurify';

import { isDocumentDesignModeActive, isMeaningfulText } from '../dom-discovery';
import { isWithinEditingHost } from '../element-policy';
import type { TranslationSegment } from '../segmenter';
import { createTranslationSanitizer } from './sanitizer';
import { validateSanitizedFragment } from './structured-validation';
import type { SegmentOutput } from './renderer-types';
import type { RenderOutcome } from './renderer-types';
import { createRestorationExecutor } from './restoration';
import type { RestorationReport, SegmentRestorationReport } from './restoration';
import { createStructuredBuilder } from './structured-builder';
import { createTextApplicationEngine } from './text-application';

export type SegmentRenderer = {
	apply: (segment: TranslationSegment, output: SegmentOutput) => RenderOutcome;
	isSourceUnchanged: (segment: TranslationSegment) => boolean;
	restoreSegment: (segmentId: string) => SegmentRestorationReport;
	restoreAll: () => RestorationReport;
	discardSegment: (segmentId: string) => void;
	hasAppliedContent: () => boolean;
	hasRestorationConflicts: () => boolean;
	isRendererManagedNode: (node: Node) => boolean;
	isExpectedRendererMutation: (record: MutationRecord) => boolean;
	takeOwnedDomTargets: () => ReadonlySet<Node>;
};

export function createSegmentRenderer(view: WindowLike): SegmentRenderer {
	const sourceDocument = view.document;
	const ownedDomTargets = new Set<Node>();
	const reportDomWrite = (node: Node): void => {
		ownedDomTargets.add(node);
	};

	const textEngine = createTextApplicationEngine({ onDomWrite: reportDomWrite });
	const structured = createStructuredBuilder(textEngine, { onDomWrite: reportDomWrite });
	const { sanitize } = createTranslationSanitizer(view);
	const restoration = createRestorationExecutor(structured, textEngine);

	const appliedOrder = new Set<string>();

	function apply(segment: TranslationSegment, output: SegmentOutput): RenderOutcome {
		if (output.format !== segment.input.format) {
			return {
				status: 'rejected',
				reason: 'format-mismatch',
				detail: 'Output format does not match the segment input format.',
			};
		}

		const outputText = output.format === 'text' ? output.text : output.html;

		if (!isMeaningfulText(outputText)) {
			return { status: 'rejected', reason: 'empty-output', detail: 'Translation output is empty.' };
		}

		if (
			appliedOrder.has(segment.segmentId) ||
			structured.hasAppliedTransaction(segment.segmentId)
		) {
			return {
				status: 'rejected',
				reason: 'already-applied',
				detail: 'Segment has already been applied.',
			};
		}

		if (isDocumentDesignModeActive(segment.snapshot.container)) {
			return {
				status: 'rejected',
				reason: 'stale-source',
				detail: 'The document switched to design mode after segmentation.',
			};
		}

		if (
			isWithinEditingHost(segment.snapshot.container) ||
			segment.snapshot.inlineElements.some((entry) => isWithinEditingHost(entry.element))
		) {
			return {
				status: 'rejected',
				reason: 'stale-source',
				detail: 'The container became an editing host after segmentation.',
			};
		}

		if (!isSourceUnchanged(segment)) {
			return {
				status: 'rejected',
				reason: 'stale-source',
				detail: 'Source DOM changed since segmentation.',
			};
		}

		const outcome =
			output.format === 'text'
				? textEngine.applyTextSegment(segment, output.text)
				: applyStructured(segment, output.html);

		if (outcome.status === 'applied') {
			appliedOrder.add(segment.segmentId);
		}

		return outcome;
	}

	function applyStructured(segment: TranslationSegment, html: string): RenderOutcome {
		try {
			const markers = new Set(segment.snapshot.inlineElements.map((entry) => entry.marker));
			const fragment = sanitize(html, markers);

			if (!fragment) {
				return { status: 'rejected', reason: 'invalid-output', detail: 'Sanitization failed.' };
			}

			const validation = validateSanitizedFragment(fragment, segment);

			if (!validation.valid) {
				return {
					status: 'rejected',
					reason: validation.unstableMarkers === true ? 'unstable-markers' : 'invalid-output',
					detail: validation.detail,
				};
			}

			const plan = structured.buildPlan(fragment, segment);

			if (!plan.ok) {
				return plan.outcome;
			}

			return structured.commitPlan(plan.plan);
		} catch (error) {
			// Validation and commit reject through RenderOutcome, but an
			// unexpected exception (a failed rollback, deep output) must not
			// escape into the scheduler callback.
			return {
				status: 'rejected',
				reason: 'invalid-output',
				detail: `Structured apply failed: ${error instanceof Error ? error.message : String(error)}`,
			};
		}
	}

	function isSourceUnchanged(segment: TranslationSegment): boolean {
		return (
			segment.snapshot.container.ownerDocument === sourceDocument &&
			structured.isSegmentSourceUnchanged(segment)
		);
	}

	function restoreSegment(segmentId: string): SegmentRestorationReport {
		const report = restoration.restoreSegment(segmentId);

		if (report.status !== 'conflicted') {
			removeApplied(segmentId);
		}

		return report;
	}

	function restoreAll(): RestorationReport {
		const report = restoration.restoreAll([...appliedOrder]);

		for (const segmentReport of report.segments) {
			if (segmentReport.status !== 'conflicted') {
				removeApplied(segmentReport.segmentId);
			}
		}

		return report;
	}

	function discardSegment(segmentId: string): void {
		structured.discardSegment(segmentId);
		textEngine.discardTextSegment(segmentId);
		restoration.forgetSegment(segmentId);
		removeApplied(segmentId);
	}

	function removeApplied(segmentId: string): void {
		appliedOrder.delete(segmentId);
	}

	function isExpectedRendererMutation(record: MutationRecord): boolean {
		if (record.type === 'characterData') {
			const target = record.target;

			return (
				target.nodeType === Node.TEXT_NODE &&
				textEngine.isExpectedTextValue(target as Text, target.nodeValue ?? '')
			);
		}

		if (record.type === 'childList') {
			const target = record.target;

			return (
				target.nodeType === Node.ELEMENT_NODE &&
				structured.isExpectedChildStructure(target as Element)
			);
		}

		return false;
	}

	function isRendererManagedNode(node: Node): boolean {
		return textEngine.isNodeOwned(node) || structured.isNodeManaged(node);
	}

	return {
		apply,
		isSourceUnchanged,
		restoreSegment,
		restoreAll,
		discardSegment,
		hasAppliedContent: () => appliedOrder.size > 0,
		hasRestorationConflicts: () => restoration.hasConflicts(),
		isRendererManagedNode,
		isExpectedRendererMutation,
		takeOwnedDomTargets: () => {
			const targets = new Set(ownedDomTargets);
			ownedDomTargets.clear();
			return targets;
		},
	};
}
