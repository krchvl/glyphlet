import type { ElementRule } from '@/shared/site-element-rules';

// A structural description of an element used to tell whether two rule sets
// cover the same page content without comparing live nodes. It is derived only
// from the document's own markup, never from text.
export type ElementFingerprint = string;

export type ElementRulePolicy = {
	isExcluded: (element: Element) => boolean;
	// Replaces the rule set and recompiles it for the current document.
	setRules: (rules: readonly ElementRule[]) => void;
	// Called before every traversal so changed DOM state is evaluated afresh.
	refresh: () => void;
	hasEnabledRules: () => boolean;
	// The current exclusion decisions, keyed by a stable element path. A rule
	// change that alters this set means the applied translation no longer
	// matches what the page should show.
	exclusionFingerprint: () => ElementFingerprint;
};

type CompiledRule = { rule: ElementRule; selector: string };

const PATH_ATTRIBUTE_LIMIT = 6;

const PATH_ATTRIBUTE_DENYLIST: ReadonlySet<string> = new Set([
	'class',
	'style',
	'title',
	'translate',
	'hidden',
	'aria-hidden',
	'aria-expanded',
	'open',
]);

function isPathAttribute(name: string): boolean {
	return (
		!PATH_ATTRIBUTE_DENYLIST.has(name) &&
		!name.startsWith('data-glyphlet-') &&
		name !== 'data-glyphlet-ignore'
	);
}

function compileRules(document: Document, rules: readonly ElementRule[]): CompiledRule[] {
	const compiled: CompiledRule[] = [];

	for (const rule of rules) {
		if (!rule.enabled) {
			continue;
		}

		try {
			document.querySelector(rule.selector);

			compiled.push({ rule, selector: rule.selector });
		} catch {
			// A selector the current document cannot parse covers nothing; the
			// rule stays stored so the user can disable or remove it.
		}
	}

	return compiled;
}

function elementPath(element: Element): string {
	const segments: string[] = [];

	for (let current: Element | null = element; current; current = current.parentElement) {
		let segment = current.localName;

		for (const attribute of [...current.attributes]) {
			if (isPathAttribute(attribute.name)) {
				segment += `[${attribute.name}=${JSON.stringify(attribute.value)}]`;
			}

			if (segment.length > PATH_ATTRIBUTE_LIMIT * 80) {
				break;
			}
		}

		const parent = current.parentElement;

		if (parent) {
			const sameTagSiblings = [...parent.children].filter(
				(sibling) => sibling.localName === current?.localName,
			);
			segment += `#${sameTagSiblings.indexOf(current)}`;
		}

		segments.unshift(segment);

		if (segments.length > 64) {
			break;
		}
	}

	return segments.join('>');
}

export function createElementRulePolicy(
	document: Document,
	initialRules: readonly ElementRule[] = [],
): ElementRulePolicy {
	let rules = initialRules;
	let compiled = compileRules(document, rules);
	let evaluation = new WeakMap<Element, boolean>();
	let fingerprint: string | null = null;

	const isExcluded = (element: Element): boolean => {
		const cached = evaluation.get(element);

		if (cached !== undefined) {
			return cached;
		}

		let excluded = false;

		for (const { selector } of compiled) {
			try {
				if (element.matches(selector)) {
					excluded = true;
					break;
				}
			} catch {
				continue;
			}
		}

		evaluation.set(element, excluded);

		return excluded;
	};

	const refresh = (): void => {
		compiled = compileRules(document, rules);
		evaluation = new WeakMap();
		fingerprint = null;
	};

	const setRules = (next: readonly ElementRule[]): void => {
		rules = next;
		refresh();
	};

	const exclusionFingerprint = (): ElementFingerprint => {
		if (fingerprint !== null) {
			return fingerprint;
		}

		const matched: string[] = [];

		for (const { selector } of compiled) {
			try {
				for (const element of document.querySelectorAll(selector)) {
					matched.push(`${selector}\u0000${elementPath(element)}`);
				}
			} catch {
				continue;
			}
		}

		matched.sort();
		fingerprint = matched.join('\u0001');

		return fingerprint;
	};

	return {
		isExcluded,
		setRules,
		refresh,
		hasEnabledRules: () => compiled.length > 0,
		exclusionFingerprint,
	};
}
