import { REFERENCE_MARKER_ATTRIBUTE } from '@/content/page-translation/element-policy';

type TagToken =
	| { readonly kind: 'open'; readonly tag: string; readonly attributes: readonly string[] }
	| { readonly kind: 'close'; readonly tag: string };

export type HtmlStructureResult =
	{ readonly valid: true } | { readonly valid: false; readonly detail: string };

const MAX_DEPTH = 64;

export function verifyHtmlStructure(expected: string, actual: string): HtmlStructureResult {
	const expectedTokens = parseTags(expected);
	if (!expectedTokens.valid) {
		return expectedTokens;
	}

	const actualTokens = parseTags(actual);
	if (!actualTokens.valid) {
		return actualTokens;
	}

	if (expectedTokens.tokens.length !== actualTokens.tokens.length) {
		return {
			valid: false,
			detail: 'The translated html does not carry the same element structure.',
		};
	}

	const expectedMarkers = markerCounts(expectedTokens.tokens);
	const actualMarkers = markerCounts(actualTokens.tokens);

	for (const [marker, count] of expectedMarkers) {
		if (count !== 1) {
			return { valid: false, detail: `Reference marker ${marker} occurs more than once.` };
		}

		if (actualMarkers.get(marker) !== 1) {
			return { valid: false, detail: `Reference marker ${marker} is missing or duplicated.` };
		}
	}

	for (let index = 0; index < expectedTokens.tokens.length; index++) {
		const expectedToken = expectedTokens.tokens[index]!;
		const actualToken = actualTokens.tokens[index]!;

		if (expectedToken.kind !== actualToken.kind || expectedToken.tag !== actualToken.tag) {
			return {
				valid: false,
				detail: 'The translated html changed the element order or nesting.',
			};
		}

		if (
			expectedToken.kind === 'open' &&
			actualToken.kind === 'open' &&
			expectedToken.attributes.join(' ') !== actualToken.attributes.join(' ')
		) {
			return {
				valid: false,
				detail: `Element <${expectedToken.tag}> changed its attributes.`,
			};
		}
	}

	return { valid: true };
}

function markerCounts(tokens: readonly TagToken[]): Map<string, number> {
	const counts = new Map<string, number>();

	for (const token of tokens) {
		if (token.kind !== 'open') {
			continue;
		}

		for (const attribute of token.attributes) {
			const separator = attribute.indexOf('=');
			if (separator < 0) {
				continue;
			}

			if (attribute.slice(0, separator) === REFERENCE_MARKER_ATTRIBUTE) {
				const marker = attribute.slice(separator + 2, -1);
				counts.set(marker, (counts.get(marker) ?? 0) + 1);
			}
		}
	}

	return counts;
}

function parseTags(
	html: string,
): { valid: true; tokens: TagToken[] } | { valid: false; detail: string } {
	const tokens: TagToken[] = [];
	let depth = 0;
	let index = 0;

	while (index < html.length) {
		const start = html.indexOf('<', index);

		if (start < 0) {
			break;
		}

		const end = html.indexOf('>', start + 1);

		if (end < 0) {
			return { valid: false, detail: 'The html contains an unterminated tag.' };
		}

		const raw = html.slice(start + 1, end).trim();
		index = end + 1;

		if (raw.startsWith('/')) {
			const tag = raw.slice(1).trim().toLowerCase();

			if (!/^[a-z][a-z0-9-]*$/.test(tag)) {
				return { valid: false, detail: `The html contains an invalid closing tag "${raw}".` };
			}

			depth -= 1;
			if (depth < 0) {
				return { valid: false, detail: `Closing tag </${tag}> has no opening tag.` };
			}

			tokens.push({ kind: 'close', tag });
			continue;
		}

		const parts = raw.split(/\s+/);
		const tag = parts.shift()?.toLowerCase() ?? '';

		if (!/^[a-z][a-z0-9-]*$/.test(tag)) {
			return { valid: false, detail: `The html contains an invalid opening tag "${raw}".` };
		}

		depth += 1;
		if (depth > MAX_DEPTH) {
			return { valid: false, detail: 'The html nesting exceeds the supported depth.' };
		}

		const attributes = parts.sort();
		if (attributes.some((attribute) => !/^[^\s=]+="[^"]*"$/.test(attribute))) {
			return { valid: false, detail: `Opening tag <${tag}> has an invalid attribute.` };
		}

		tokens.push({ kind: 'open', tag, attributes });
	}

	if (depth !== 0) {
		return { valid: false, detail: 'The html contains an unclosed element.' };
	}

	return { valid: true, tokens };
}
