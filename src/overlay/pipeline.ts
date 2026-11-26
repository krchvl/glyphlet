import { applyOverlaySafely } from './applier';
import { findMatches } from './matcher';
import { selectEligibleRules } from './selector';
import type { LanguagePair } from './selector';
import type { SpanMapper, EngineSentenceRange } from './mapping';
import type { TranslationInputFormat } from '@/shared/messaging';
import type { OverlaySnapshot } from './types';

export type OverlaySegmentInput = {
	readonly snapshot: OverlaySnapshot;
	readonly pair: LanguagePair;
	readonly mapper: SpanMapper;
	readonly format: TranslationInputFormat;
	readonly sourceText: string;
	readonly translatedText: string;
	readonly sentences: readonly EngineSentenceRange[];
};

export type OverlaySegmentOutcome = {
	readonly text: string;
	readonly appliedCount: number;
	readonly skippedCount: number;
	readonly degraded: boolean;
};

// One place decides whether an overlay may touch a translated segment: the caller hands over the
// snapshot it took for the request and gets back either a rewritten text or the engine output.
export function applyOverlayToSegment(input: OverlaySegmentInput): OverlaySegmentOutcome {
	const eligible = selectEligibleRules(input.snapshot, input.pair);

	if (eligible.length === 0 || !input.mapper.canApplyPost) {
		return unchanged(input.translatedText);
	}

	try {
		return applyMatches(input, eligible);
	} catch {
		// Nothing inside the layer is allowed to cost the user the translation it already has.
		return unchanged(input.translatedText);
	}
}

function applyMatches(
	input: OverlaySegmentInput,
	eligible: ReturnType<typeof selectEligibleRules>,
): OverlaySegmentOutcome {
	const { matches } = findMatches(input.sourceText, eligible);

	if (matches.length === 0) {
		return unchanged(input.translatedText);
	}

	const application = applyOverlaySafely({
		sourceText: input.sourceText,
		translatedText: input.translatedText,
		matches,
		candidates: input.mapper.map({
			sourceText: input.sourceText,
			translatedText: input.translatedText,
			matches,
			sentences: Array.isArray(input.sentences) ? input.sentences : [],
			format: input.format,
		}),
	});

	return {
		text: application.text,
		appliedCount: application.appliedCount,
		skippedCount: application.skippedCount,
		degraded: application.degraded,
	};
}

function unchanged(translatedText: string): OverlaySegmentOutcome {
	return { text: translatedText, appliedCount: 0, skippedCount: 0, degraded: false };
}
