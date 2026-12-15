import type { SentenceRange } from '@/shared/engine-contracts';
import type { TranslationInputFormat } from '@/shared/messaging';

import type { Utf16Range } from './utf8-range';
import type { OverlayMatch } from './types';

// Engine sentence ranges are UTF-8 byte offsets into the text the worker was given, so every
// range has to pass through the offset map before it can index a JavaScript string.
export type EngineSentenceRange = {
	readonly source: SentenceRange;
	readonly target: SentenceRange;
};

export type SpanMapInput = {
	readonly sourceText: string;
	readonly translatedText: string;
	readonly matches: readonly OverlayMatch[];
	readonly sentences: readonly EngineSentenceRange[];
	readonly format: TranslationInputFormat;
};

// 'exact' is the only status the applier may act on: the range in the translated text is
// known to correspond to the whole matched span in the source.
export type SpanStatus = 'exact' | 'partial' | 'ambiguous' | 'invalid';

export type SpanCandidate = {
	readonly match: OverlayMatch;
	readonly status: SpanStatus;
	// UTF-16 code unit range within the translated text; present only for an exact span.
	readonly target: Utf16Range | null;
};

export type SpanMapper = {
	readonly id: 'sentence-spans' | 'tag-alignment' | 'none';
	readonly canApplyPost: boolean;
	// False while no mechanism can locate a term inside a sentence, which the interface uses
	// to phrase its diagnostics instead of hardcoding the current limitation.
	readonly canMapPartial: boolean;
	map: (input: SpanMapInput) => readonly SpanCandidate[];
};

export const NO_SPAN_MAPPER: SpanMapper = Object.freeze({
	id: 'none',
	canApplyPost: false,
	canMapPartial: false,
	map: () => [],
});
