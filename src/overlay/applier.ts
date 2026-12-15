import { renderOverlayTarget } from './target-case';
import type { SpanCandidate, SpanStatus } from './mapping';
import type { Utf16Range } from './utf8-range';
import type { OverlayApplication, OverlayDecision, OverlayMatch, OverlayRule } from './types';

type Splice = {
	readonly start: number;
	readonly end: number;
	readonly text: string;
};

export type ApplyOverlayInput = {
	readonly sourceText: string;
	readonly translatedText: string;
	readonly matches: readonly OverlayMatch[];
	readonly candidates: readonly SpanCandidate[];
};

// The applier deliberately knows nothing about sentences, registers or the engine: it acts on the
// ranges a SpanMapper vouched for and leaves everything else exactly as the engine returned it.
export function applyOverlay(input: ApplyOverlayInput): OverlayApplication {
	if (input.candidates.length !== input.matches.length) {
		return degradedApplication(input.translatedText, input.matches);
	}

	const chosen: Splice[] = [];
	const decisions: OverlayDecision[] = [];
	let degraded = false;

	for (let index = 0; index < input.matches.length; index += 1) {
		const match = input.matches[index] as OverlayMatch;
		const candidate = input.candidates[index] as SpanCandidate;

		if (!match.selected) {
			decisions.push({ match, applied: false, reason: 'not_selected' });
			continue;
		}

		if (candidate.status !== 'exact') {
			decisions.push({ match, applied: false, reason: skippedFor(candidate.status) });
			continue;
		}

		const target = usableTarget(candidate, input.translatedText);

		if (target === null) {
			degraded = true;
			decisions.push({ match, applied: false, reason: 'invalid_span' });
			continue;
		}

		if (overlaps(chosen, target)) {
			degraded = true;
			decisions.push({ match, applied: false, reason: 'invalid_span' });
			continue;
		}

		chosen.push({
			start: target.start,
			end: target.end,
			text: replacementText(match, input.sourceText),
		});
		decisions.push({ match, applied: true, reason: null });
	}

	return {
		text: splice(input.translatedText, chosen),
		decisions,
		appliedCount: chosen.length,
		skippedCount: decisions.length - chosen.length,
		degraded,
	};
}

// A defect inside the layer must never cost the user the translation, so any unexpected result is
// replaced by the untouched engine output plus a degraded marker.
export function applyOverlaySafely(input: ApplyOverlayInput): OverlayApplication {
	try {
		const result = applyOverlay(input);
		const consistent =
			typeof result.text === 'string' &&
			result.decisions.length === input.matches.length &&
			result.appliedCount + result.skippedCount === input.matches.length;

		return consistent ? result : degradedApplication(input.translatedText, input.matches);
	} catch {
		return degradedApplication(input.translatedText, input.matches);
	}
}

function skippedFor(status: Exclude<SpanStatus, 'exact'>): OverlayDecision['reason'] {
	if (status === 'partial') {
		return 'partial_span';
	}

	return status === 'ambiguous' ? 'ambiguous_span' : 'invalid_span';
}

function usableTarget(candidate: SpanCandidate, translatedText: string): Utf16Range | null {
	const target = candidate.target;

	if (target === null || !Number.isInteger(target.start) || !Number.isInteger(target.end)) {
		return null;
	}

	if (target.start < 0 || target.end > translatedText.length || target.end < target.start) {
		return null;
	}

	return target;
}

function overlaps(chosen: readonly Splice[], target: Utf16Range): boolean {
	return chosen.some((span) => target.start < span.end && target.end > span.start);
}

function replacementText(match: OverlayMatch, sourceText: string): string {
	const rule: OverlayRule = match.rule;

	return renderOverlayTarget(rule, sourceText.slice(match.start, match.end));
}

// Ranges are applied from the end of the text backwards so that each splice leaves the offsets of
// the remaining ones untouched.
function splice(text: string, chosen: readonly Splice[]): string {
	const ordered = chosen.slice().sort((left, right) => right.start - left.start);
	let result = text;

	for (const span of ordered) {
		result = result.slice(0, span.start) + span.text + result.slice(span.end);
	}

	return result;
}

function degradedApplication(text: string, matches: readonly OverlayMatch[]): OverlayApplication {
	return {
		text,
		decisions: matches.map((match) => ({ match, applied: false, reason: 'invalid_span' as const })),
		appliedCount: 0,
		skippedCount: matches.length,
		degraded: true,
	};
}
