import type { OverlayRule } from './types';

type SourceCase = 'upper' | 'title' | 'as_is';

// Case adaptation is derived from the matched source text alone and stays locale-independent,
// so a term rendered in caps in the interface does not come back in lower case (dictionaries.md §7).
export function renderOverlayTarget(rule: OverlayRule, matchedSource: string): string {
	if (rule.targetCase !== 'match_source') {
		return rule.target;
	}

	const pattern = sourceCasePattern(matchedSource);

	if (pattern === 'upper') {
		return rule.target.toUpperCase();
	}

	return pattern === 'title' ? capitalize(rule.target) : rule.target;
}

export function sourceCasePattern(value: string): SourceCase {
	const units = Array.from(value).filter(isCased);

	if (units.length === 0) {
		return 'as_is';
	}

	if (units.every(isUpper)) {
		return 'upper';
	}

	return isUpper(units[0] ?? '') && units.slice(1).every(isLower) ? 'title' : 'as_is';
}

function capitalize(value: string): string {
	const units = Array.from(value);
	const index = units.findIndex(isCased);

	if (index === -1) {
		return value;
	}

	const first = units[index] ?? '';

	units[index] = first.toUpperCase();

	return units.join('');
}

function isCased(char: string): boolean {
	return char !== char.toLowerCase() || char !== char.toUpperCase();
}

function isUpper(char: string): boolean {
	return char !== char.toLowerCase() && char === char.toUpperCase();
}

function isLower(char: string): boolean {
	return char === char.toLowerCase() && char !== char.toUpperCase();
}
