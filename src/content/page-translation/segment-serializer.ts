import { isMeaningfulText } from './dom-discovery';
import { REFERENCE_MARKER_ATTRIBUTE } from './element-policy';
import type { InlineCloseToken, InlineOpenToken, TextRun, TextToken } from './dom-discovery';

export type SegmentTextPiece = {
	text: string;
	sourceStart: number;
	sourceEnd: number;
	trimmable: boolean;
};

export type NormalizedTextToken = {
	kind: 'text';
	node: Text;
	startOffset: number;
	endOffset: number;
	normStart: number;
	normEnd: number;
	text: string;
	pieces: SegmentTextPiece[];
};

export type NormalizedToken = NormalizedTextToken | InlineOpenToken | InlineCloseToken;

export type NormalizedRun = {
	tokens: NormalizedToken[];
	normalizedText: string;
};

export type SerializedSegmentInput = {
	format: 'text' | 'html';
	payload: string;
	inlineElements: Array<{ element: Element; tagName: string; marker: string; hasText: boolean }>;
};

type NormalizedTokenList = Array<NormalizedTextToken | InlineOpenToken | InlineCloseToken>;

type NormalizeState = {
	pendingSpace: boolean;
	afterBreak: boolean;
};

const HTML_SPACE_PATTERN = /[\t\n\f\r ]/;

const PRE_LINE_SPACE_PATTERN = /[\t\f ]/;

function normalizeTextToken(token: TextToken, state: NormalizeState): NormalizedTextToken {
	const pieces: SegmentTextPiece[] = [];

	if (token.whitespaceMode === 'preserve') {
		if (token.text.length > 0) {
			pieces.push({
				text: token.text,
				sourceStart: 0,
				sourceEnd: token.text.length,
				trimmable: false,
			});
		}
		state.pendingSpace = false;
		state.afterBreak = false;
	} else if (token.whitespaceMode === 'collapse') {
		normalizeCollapsibleText(token.text, state, pieces);
	} else {
		normalizePreLineText(token.text, state, pieces);
	}

	return {
		kind: 'text',
		node: token.node,
		startOffset: token.startOffset,
		endOffset: token.endOffset,
		normStart: 0,
		normEnd: 0,
		text: pieces.map((piece) => piece.text).join(''),
		pieces,
	};
}

function normalizeCollapsibleText(
	source: string,
	state: NormalizeState,
	pieces: SegmentTextPiece[],
): void {
	let index = 0;

	while (index < source.length) {
		const isSpace = HTML_SPACE_PATTERN.test(source[index] ?? '');
		let end = index;

		if (isSpace) {
			while (end < source.length && HTML_SPACE_PATTERN.test(source[end] ?? '')) {
				end += 1;
			}

			if (!state.pendingSpace) {
				pieces.push({ text: ' ', sourceStart: index, sourceEnd: index + 1, trimmable: true });
				state.pendingSpace = true;
			}
		} else {
			while (end < source.length && !HTML_SPACE_PATTERN.test(source[end] ?? '')) {
				end += 1;
			}

			pieces.push({
				text: source.slice(index, end),
				sourceStart: index,
				sourceEnd: end,
				trimmable: false,
			});
			state.pendingSpace = false;
			state.afterBreak = false;
		}

		index = end;
	}
}

function normalizePreLineText(
	source: string,
	state: NormalizeState,
	pieces: SegmentTextPiece[],
): void {
	let index = 0;

	while (index < source.length) {
		const char = source[index] ?? '';

		if (char === '\n' || char === '\r') {
			const breakStart = index;
			const breakEnd =
				char === '\r' && source[index + 1] === '\n' ? breakStart + 2 : breakStart + 1;
			index = breakEnd;

			while (index < source.length && PRE_LINE_SPACE_PATTERN.test(source[index] ?? '')) {
				index += 1;
			}

			pieces.push({
				text: '\n',
				sourceStart: breakStart,
				sourceEnd: breakEnd,
				// A pre-line segment break is a forced line break (CSS Text §4.1.3),
				// not collapsible whitespace: it survives run edge trimming.
				trimmable: false,
			});
			state.pendingSpace = false;
			state.afterBreak = true;
			continue;
		}

		if (PRE_LINE_SPACE_PATTERN.test(char)) {
			let end = index;
			while (end < source.length && PRE_LINE_SPACE_PATTERN.test(source[end] ?? '')) {
				end += 1;
			}

			if (!state.afterBreak && !state.pendingSpace) {
				pieces.push({ text: ' ', sourceStart: index, sourceEnd: index + 1, trimmable: true });
				state.pendingSpace = true;
			}
			index = end;
			continue;
		}

		let end = index;
		while (
			end < source.length &&
			!PRE_LINE_SPACE_PATTERN.test(source[end] ?? '') &&
			source[end] !== '\n' &&
			source[end] !== '\r'
		) {
			end += 1;
		}

		pieces.push({
			text: source.slice(index, end),
			sourceStart: index,
			sourceEnd: end,
			trimmable: false,
		});
		state.pendingSpace = false;
		state.afterBreak = false;
		index = end;
	}
}

function removeSpacesBeforeBreaks(tokens: NormalizedTokenList): void {
	type PieceRef = { token: NormalizedTextToken; piece: SegmentTextPiece };

	const flat: PieceRef[] = [];
	for (const token of tokens) {
		if (token.kind !== 'text') {
			continue;
		}
		for (const piece of token.pieces) {
			flat.push({ token, piece });
		}
	}

	const removed = new Set<SegmentTextPiece>();
	for (let index = 0; index < flat.length; index += 1) {
		const ref = flat[index];
		// "\n" pieces only originate from pre-line segment breaks: collapse modes
		// turn newlines into spaces, preserve modes copy them into content runs.
		if (!ref || ref.piece.text !== '\n') {
			continue;
		}

		for (let previous = index - 1; previous >= 0; previous -= 1) {
			const previousRef = flat[previous];
			if (!previousRef || removed.has(previousRef.piece)) {
				continue;
			}

			if (previousRef.piece.text === ' ' && previousRef.piece.trimmable) {
				removed.add(previousRef.piece);
			}
			break;
		}
	}

	if (removed.size === 0) {
		return;
	}

	for (const token of tokens) {
		if (token.kind !== 'text' || token.pieces.length === 0) {
			continue;
		}

		const kept = token.pieces.filter((piece) => !removed.has(piece));
		if (kept.length !== token.pieces.length) {
			token.pieces = kept;
			token.text = kept.map((piece) => piece.text).join('');
		}
	}
}

function removeEmptyInlinePairs(tokens: NormalizedTokenList): NormalizedTokenList {
	type Frame = { open: InlineOpenToken; children: NormalizedTokenList; hasContent: boolean };

	const output: NormalizedTokenList = [];
	const stack: Frame[] = [];

	for (const token of tokens) {
		if (token.kind === 'inline-open') {
			stack.push({ open: token, children: [], hasContent: false });
			continue;
		}

		if (token.kind === 'inline-close') {
			const frame = stack.pop();
			if (!frame) {
				throw new Error('Serializer invariant broken: unbalanced inline close token.');
			}

			if (!frame.hasContent) {
				continue;
			}

			const parent = stack[stack.length - 1];
			if (parent) {
				parent.children.push(frame.open, ...frame.children, token);
				parent.hasContent = true;
			} else {
				output.push(frame.open, ...frame.children, token);
			}
			continue;
		}

		const parent = stack[stack.length - 1];
		if (parent) {
			parent.children.push(token);
			if (token.text.length > 0) {
				parent.hasContent = true;
			}
		} else {
			output.push(token);
		}
	}

	if (stack.length > 0) {
		throw new Error('Serializer invariant broken: unclosed inline elements after normalization.');
	}

	return output;
}

function trimLeadingPieces(token: NormalizedTextToken): void {
	while (token.pieces.length > 0) {
		const first = token.pieces[0];
		if (!first || !first.trimmable) {
			break;
		}
		token.pieces.shift();
	}
	token.text = token.pieces.map((piece) => piece.text).join('');
}

function trimTrailingPieces(token: NormalizedTextToken): void {
	while (token.pieces.length > 0) {
		const last = token.pieces[token.pieces.length - 1];
		if (!last || !last.trimmable) {
			break;
		}
		token.pieces.pop();
	}
	token.text = token.pieces.map((piece) => piece.text).join('');
}

function trimTokenEdges(tokens: NormalizedTokenList): void {
	// The run edges extend through inline wrappers: leading and trailing
	// collapsible whitespace is trimmed across structural tokens until the first
	// text that survives trimming, mirroring CSS collapsing at block edges.
	for (const token of tokens) {
		if (token.kind !== 'text') {
			continue;
		}

		trimLeadingPieces(token);
		if (token.text.length > 0) {
			break;
		}
	}

	for (let index = tokens.length - 1; index >= 0; index -= 1) {
		const token = tokens[index];
		if (!token || token.kind !== 'text') {
			continue;
		}

		trimTrailingPieces(token);
		if (token.text.length > 0) {
			break;
		}
	}
}

function assignNormOffsets(tokens: NormalizedTokenList): string {
	let norm = 0;
	let normalizedText = '';

	for (const token of tokens) {
		if (token.kind !== 'text') {
			continue;
		}

		token.normStart = norm;
		for (const piece of token.pieces) {
			norm += piece.text.length;
		}
		token.normEnd = norm;
		token.text = token.pieces.map((piece) => piece.text).join('');
		normalizedText += token.text;
	}

	return normalizedText;
}

export function normalizeRun(run: TextRun): NormalizedRun {
	const state: NormalizeState = { pendingSpace: false, afterBreak: false };
	const tokens: NormalizedTokenList = [];

	for (const token of run.tokens) {
		tokens.push(token.kind === 'text' ? normalizeTextToken(token, state) : token);
	}

	removeSpacesBeforeBreaks(tokens);

	// Trimming runs before the empty-pair cleanup so that a pair emptied by the
	// edge trim is removed instead of surviving as a markerless empty element.
	trimTokenEdges(tokens);
	const cleaned = removeEmptyInlinePairs(tokens);
	const normalizedText = assignNormOffsets(cleaned);

	return { tokens: cleaned, normalizedText };
}

export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

export function buildSegmentInput(tokens: NormalizedToken[]): SerializedSegmentInput {
	let hasInline = false;
	const textParts: string[] = [];

	for (const token of tokens) {
		if (token.kind === 'text') {
			textParts.push(token.text);
		} else {
			hasInline = true;
		}
	}

	if (!hasInline) {
		return { format: 'text', payload: textParts.join(''), inlineElements: [] };
	}

	const inlineElements: SerializedSegmentInput['inlineElements'] = [];
	const parts: string[] = [];
	let markerNumber = 0;
	const openMarkers: Array<{ marker: string; hasText: boolean }> = [];

	for (const token of tokens) {
		if (token.kind === 'text') {
			if (isMeaningfulText(token.text)) {
				for (const open of openMarkers) {
					open.hasText = true;
				}
			}

			parts.push(escapeHtml(token.text));
			continue;
		}

		if (token.kind === 'inline-open') {
			markerNumber += 1;
			const marker = String(markerNumber);
			const entry = {
				element: token.element,
				tagName: token.element.localName,
				marker,
				hasText: false,
			};
			inlineElements.push(entry);
			openMarkers.push({ marker, hasText: false });
			parts.push(`<${token.element.localName} ${REFERENCE_MARKER_ATTRIBUTE}="${marker}">`);
			continue;
		}

		const closed = openMarkers.pop();

		if (closed) {
			const entry = inlineElements.find((candidate) => candidate.marker === closed.marker);

			if (entry) {
				entry.hasText = closed.hasText;
			}
		}

		parts.push(`</${token.element.localName}>`);
	}

	return { format: 'html', payload: parts.join(''), inlineElements };
}
