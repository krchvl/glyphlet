// Matching happens in a normalized comparison domain while every match keeps its
// coordinates in the untranslated source text, so a future SpanMapper can splice into
// the original offsets without a second mapping step (dictionaries.md §7).

export type NormalizedView = {
	readonly text: string;
	// starts[i] and ends[i] bound the original code units that produced text[i]. A boundary
	// therefore never falls inside a character that normalization merged together.
	readonly starts: readonly number[];
	readonly ends: readonly number[];
};

const WHITESPACE_PATTERN = /\s/u;

// Canonical composition and reordering never cross a starter (combining class 0), so a
// normalization region starts at a starter and continues through non-starters. Marks are
// the bulk of non-starters; the Hangul jamo blocks are non-starters outside the Mark
// category and are listed explicitly. The approximation is safe because buildNormalizedView
// verifies its result against the whole-string normalization and refuses to match when the
// two disagree.
const NON_STARTER_PATTERN = /[\p{M}\u1100-\u11FF\uA960-\uA97F\uD7B0-\uD7FF]/u;

type Region = {
	readonly start: number;
	readonly end: number;
	readonly text: string;
};

export function buildNormalizedView(value: string): NormalizedView | null {
	const regions = readRegions(value);
	const normalized = regions.map((region) => region.text).join('');

	if (normalized !== value.normalize('NFC')) {
		return null;
	}

	return collapseWhitespace(regions);
}

export function normalizeRuleSource(value: string): string {
	const trimmed = value.trim();
	const view = buildNormalizedView(trimmed);

	return view?.text ?? trimmed.normalize('NFC').replace(/\s+/gu, ' ');
}

export type ComparisonView = {
	readonly text: string;
	readonly starts: readonly number[];
	readonly ends: readonly number[];
};

// Simple case folding is applied per code unit with String.prototype.toLowerCase, which is
// locale-independent (dictionaries.md §7). Folding may change the code unit count, so the
// comparison domain carries its own copy of the original bounds.
export function buildComparisonView(view: NormalizedView, foldCase: boolean): ComparisonView {
	if (!foldCase) {
		return { text: view.text, starts: view.starts, ends: view.ends };
	}

	const chars: string[] = [];
	const starts: number[] = [];
	const ends: number[] = [];

	for (let index = 0; index < view.text.length; index += 1) {
		const folded = (view.text[index] ?? '').toLowerCase();

		for (let foldedIndex = 0; foldedIndex < folded.length; foldedIndex += 1) {
			chars.push(folded[foldedIndex] ?? '');
			starts.push(view.starts[index] ?? 0);
			ends.push(view.ends[index] ?? 0);
		}
	}

	return { text: chars.join(''), starts, ends };
}

export function foldRuleSource(value: string, foldCase: boolean): string {
	return foldCase ? value.toLowerCase() : value;
}

export function originalRange(
	view: ComparisonView,
	from: number,
	to: number,
): { start: number; end: number } | null {
	const start = view.starts[from];
	const end = view.ends[to - 1];

	if (start === undefined || end === undefined || end < start) {
		return null;
	}

	return { start, end };
}

function readRegions(value: string): Region[] {
	const regions: Region[] = [];
	let position = 0;

	while (position < value.length) {
		const end = readRegion(value, position);
		const text = value.slice(position, end).normalize('NFC');

		regions.push({ start: position, end, text });
		position = end;
	}

	return regions;
}

function readRegion(value: string, position: number): number {
	let cursor = position + codeUnitLength(value, position);

	while (cursor < value.length) {
		const size = codeUnitLength(value, cursor);

		if (!NON_STARTER_PATTERN.test(value.slice(cursor, cursor + size))) {
			break;
		}

		cursor += size;
	}

	return cursor;
}

function codeUnitLength(value: string, position: number): number {
	const first = value.charCodeAt(position);
	const second = value.charCodeAt(position + 1);

	return isHighSurrogate(first) && isLowSurrogate(second) ? 2 : 1;
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

function collapseWhitespace(regions: readonly Region[]): NormalizedView {
	const chars: string[] = [];
	const starts: number[] = [];
	const ends: number[] = [];
	let pendingSpace: { start: number; end: number } | null = null;

	for (const region of regions) {
		const bounds = regionBounds(region);

		for (let index = 0; index < region.text.length; index += 1) {
			const char = region.text[index] ?? '';
			const bound = bounds[index] ?? { start: region.start, end: region.end };

			// The single space that replaces a run owns every original whitespace character, so a
			// match boundary can never fall between two of them.
			if (WHITESPACE_PATTERN.test(char)) {
				pendingSpace =
					pendingSpace === null
						? { start: bound.start, end: bound.end }
						: { start: pendingSpace.start, end: bound.end };
				continue;
			}

			if (pendingSpace !== null && chars.length > 0) {
				chars.push(' ');
				starts.push(pendingSpace.start);
				ends.push(pendingSpace.end);
			}

			pendingSpace = null;
			chars.push(char);
			starts.push(bound.start);
			ends.push(bound.end);
		}
	}

	return { text: chars.join(''), starts, ends };
}

// A region whose normalized form kept the same code unit count maps one to one; a region that
// normalization composed into fewer units is owned by every produced character, so a match
// boundary around it covers the whole original sequence.
function regionBounds(region: Region): { start: number; end: number }[] {
	if (region.text.length === region.end - region.start) {
		return region.text.split('').map((_, index) => ({
			start: region.start + index,
			end: region.start + index + 1,
		}));
	}

	return region.text.split('').map(() => ({ start: region.start, end: region.end }));
}
