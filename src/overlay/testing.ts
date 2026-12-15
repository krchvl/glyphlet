import { normalizeRuleSource } from './normalize';
import type { EngineSentenceRange } from './mapping';
import type { OverlayRule } from './types';
import { OVERLAY_SCHEMA_VERSION } from './types';

const ENCODER = new TextEncoder();

// Engine ranges are UTF-8 byte offsets, so a fixture has to encode the substrings it splits a
// segment into rather than counting characters.
export function sentenceRanges(
	sources: readonly string[],
	targets: readonly string[],
): EngineSentenceRange[] {
	let sourceBytes = 0;
	let targetBytes = 0;

	return sources.map((source, index) => {
		const sourceLength = ENCODER.encode(source).length;
		const targetLength = ENCODER.encode(targets[index] ?? '').length;
		const range = {
			source: { begin: sourceBytes, end: sourceBytes + sourceLength },
			target: { begin: targetBytes, end: targetBytes + targetLength },
		};

		sourceBytes += sourceLength;
		targetBytes += targetLength;

		return range;
	});
}

export type TestRuleOptions = Partial<
	Omit<OverlayRule, 'schemaVersion' | 'normalizedSource' | 'id' | 'source' | 'target'>
>;

export function createTestRule(
	id: string,
	source: string,
	target: string,
	options: TestRuleOptions = {},
): OverlayRule {
	const rule: OverlayRule = {
		schemaVersion: OVERLAY_SCHEMA_VERSION,
		id,
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		normalizedSource: '',
		source,
		target,
		caseSensitive: false,
		boundary: 'whole_term',
		targetCase: 'fixed',
		enabled: true,
		origin: 'user',
		priority: 0,
		createdAt: 0,
		updatedAt: 0,
		...options,
	};

	return { ...rule, normalizedSource: normalizeRuleSource(source) };
}

export function createTestRules(
	pairs: readonly [string, string][],
	options: TestRuleOptions = {},
): OverlayRule[] {
	return pairs.map(([source, target], index) =>
		createTestRule(`rule-${index}`, source, target, options),
	);
}
