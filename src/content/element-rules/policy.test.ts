// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import type { ElementRule } from '@/shared/site-element-rules';
import { createTestDocument } from '@/content/page-translation/testing';

import { createElementRulePolicy } from './policy';

function rule(overrides: Partial<ElementRule> = {}): ElementRule {
	return {
		id: 'rule-1',
		selector: '#comments',
		label: 'Comments · div',
		enabled: true,
		createdAt: 0,
		...overrides,
	};
}

describe('createElementRulePolicy', () => {
	it('matches only enabled rules', () => {
		const document = createTestDocument('<div id="comments">A</div><div id="ads">B</div>');
		const policy = createElementRulePolicy(document, [
			rule(),
			rule({ id: 'rule-2', selector: '#ads', enabled: false }),
		]);

		expect(policy.isExcluded(document.getElementById('comments') as Element)).toBe(true);
		expect(policy.isExcluded(document.getElementById('ads') as Element)).toBe(false);
		expect(policy.hasEnabledRules()).toBe(true);
	});

	it('treats an unparsable selector as matching nothing', () => {
		const document = createTestDocument('<div id="comments">A</div>');
		const policy = createElementRulePolicy(document, [
			rule({ selector: 'div[' }),
			rule({ id: 'valid', selector: '#comments' }),
		]);

		expect(policy.isExcluded(document.getElementById('comments') as Element)).toBe(true);
		expect(createElementRulePolicy(document, [rule({ selector: 'div[' })]).hasEnabledRules()).toBe(
			false,
		);
	});

	it('caches decisions until refresh picks up new rules', () => {
		const document = createTestDocument('<div id="comments">A</div>');
		const rules: ElementRule[] = [];
		const policy = createElementRulePolicy(document, rules);
		const element = document.getElementById('comments') as Element;

		expect(policy.isExcluded(element)).toBe(false);

		rules.push(rule());
		expect(policy.isExcluded(element)).toBe(false);

		policy.refresh();
		expect(policy.isExcluded(element)).toBe(true);
	});

	it('reports a fingerprint change only when the matched set changes', () => {
		const document = createTestDocument(
			'<main id="app"><section id="comments">A</section><aside>B</aside></main>',
		);
		const rules: ElementRule[] = [rule()];
		const policy = createElementRulePolicy(document, rules);
		const before = policy.exclusionFingerprint();

		policy.refresh();
		expect(policy.exclusionFingerprint()).toBe(before);

		rules[0] = rule({ enabled: false });
		policy.refresh();
		expect(policy.exclusionFingerprint()).not.toBe(before);

		rules[0] = rule({ selector: '#app > aside' });
		policy.refresh();
		expect(policy.exclusionFingerprint()).not.toBe(before);
	});

	it('ignores styling attributes when fingerprinting matches', () => {
		const document = createTestDocument('<div id="comments" class="a">A</div>');
		const policy = createElementRulePolicy(document, [rule()]);
		const before = policy.exclusionFingerprint();

		(document.getElementById('comments') as Element).className = 'b';
		policy.refresh();

		expect(policy.exclusionFingerprint()).toBe(before);
	});
});
