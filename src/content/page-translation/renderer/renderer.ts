import type { WindowLike } from 'dompurify';

import { isMeaningfulText } from '../dom-discovery';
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
};

export function createSegmentRenderer(view: WindowLike): SegmentRenderer {
	const textEngine = createTextApplicationEngine();
	const structured = createStructuredBuilder(textEngine);
	const { sanitize } = createTranslationSanitizer(view);
	const restoration = createRestorationExecutor(structured, textEngine);

	const appliedOrder: string[] = [];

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
			appliedOrder.includes(segment.segmentId) ||
			structured.hasAppliedTransaction(segment.segmentId)
		) {
			return {
				status: 'rejected',
				reason: 'already-applied',
				detail: 'Segment has already been applied.',
			};
		}

		const outcome =
			output.format === 'text'
				? textEngine.applyTextSegment(segment, output.text)
				: applyStructured(segment, output.html);

		if (outcome.status === 'applied') {
			appliedOrder.push(segment.segmentId);
		}

		return outcome;
	}

	function applyStructured(segment: TranslationSegment, html: string): RenderOutcome {
		const markers = new Set(segment.snapshot.inlineElements.map((entry) => entry.marker));
		const fragment = sanitize(html, markers);

		if (!fragment) {
			return { status: 'rejected', reason: 'invalid-output', detail: 'Sanitization failed.' };
		}

		const validation = validateSanitizedFragment(fragment, segment);

		if (!validation.valid) {
			return { status: 'rejected', reason: 'invalid-output', detail: validation.detail };
		}

		if (!structured.isSegmentSourceUnchanged(segment)) {
			return {
				status: 'rejected',
				reason: 'stale-source',
				detail: 'Source DOM changed since segmentation.',
			};
		}

		const plan = structured.buildPlan(fragment, segment);

		if (!plan.ok) {
			return plan.outcome;
		}

		return structured.commitPlan(plan.plan);
	}

	function isSourceUnchanged(segment: TranslationSegment): boolean {
		return structured.isSegmentSourceUnchanged(segment);
	}

	function restoreSegment(segmentId: string): SegmentRestorationReport {
		const report = restoration.restoreSegment(segmentId);

		if (report.status !== 'conflicted') {
			removeApplied(segmentId);
		}

		return report;
	}

	function restoreAll(): RestorationReport {
		const report = restoration.restoreAll(appliedOrder);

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
		const index = appliedOrder.indexOf(segmentId);

		if (index >= 0) {
			appliedOrder.splice(index, 1);
		}
	}

	return {
		apply,
		isSourceUnchanged,
		restoreSegment,
		restoreAll,
		discardSegment,
	};
}
