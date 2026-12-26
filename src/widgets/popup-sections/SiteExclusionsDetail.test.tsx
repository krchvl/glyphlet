// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ElementRuleEntry } from '@/shared/messaging';

import { SiteExclusionsDetail } from './SiteExclusionsDetail';

const ORIGIN = 'https://nousai.site';

function rule(overrides: Partial<ElementRuleEntry> = {}): ElementRuleEntry {
	return {
		id: 'rule-1',
		selector: '#comments',
		label: 'Comments · div',
		enabled: true,
		createdAt: 1,
		...overrides,
	};
}

function harness(rules: ElementRuleEntry[] = [rule()]) {
	let current = rules;

	const load = vi.fn(async (origin: string) => ({ origin, rules: current }));
	const toggle = vi.fn(async (origin: string, id: string, enabled: boolean) => {
		current = current.map((entry) => (entry.id === id ? { ...entry, enabled } : entry));

		return { origin, rules: current };
	});
	const remove = vi.fn(async (origin: string, id: string) => {
		current = current.filter((entry) => entry.id !== id);

		return { origin, rules: current };
	});

	render(<SiteExclusionsDetail origin={ORIGIN} load={load} toggle={toggle} remove={remove} />);

	return { load, toggle, remove };
}

describe('SiteExclusionsDetail', () => {
	afterEach(() => cleanup());

	it('shows the site host, origin and its rules', async () => {
		harness();

		expect(await screen.findByRole('heading', { name: 'nousai.site' })).toBeInTheDocument();
		expect(screen.getByText(`${ORIGIN} · 1 element`)).toBeInTheDocument();
		expect(screen.getByText('Comments · div')).toBeInTheDocument();
		expect(screen.getByText('#comments')).toBeInTheDocument();
	});

	it('turns a rule off from its switch', async () => {
		const { toggle } = harness();

		const control = await screen.findByRole('switch', { name: 'Exclude Comments · div' });

		await userEvent.click(control);

		await waitFor(() => expect(toggle).toHaveBeenCalledExactlyOnceWith(ORIGIN, 'rule-1', false));
	});

	it('deletes a rule from its button', async () => {
		const { remove } = harness();

		await userEvent.click(
			await screen.findByRole('button', { name: 'Delete excluded element Comments · div' }),
		);

		expect(remove).toHaveBeenCalledExactlyOnceWith(ORIGIN, 'rule-1');
		await waitFor(() => expect(screen.queryByText('#comments')).toBeNull());
	});

	it('explains a site with no rules left', async () => {
		harness([]);

		expect(await screen.findByText('This site has no excluded elements.')).toBeInTheDocument();
	});

	it('reports a failed load instead of an empty list', async () => {
		const load = vi.fn(async () => {
			throw new Error('gone');
		});

		render(<SiteExclusionsDetail origin={ORIGIN} load={load} toggle={vi.fn()} remove={vi.fn()} />);

		expect(
			await screen.findByText('Couldn’t load the excluded elements. Try again.'),
		).toBeInTheDocument();
	});

	it('reports a failed change without dropping the rule', async () => {
		const load = vi.fn(async (origin: string) => ({ origin, rules: [rule()] }));

		render(
			<SiteExclusionsDetail
				origin={ORIGIN}
				load={load}
				toggle={vi.fn(async () => {
					throw new Error('refused');
				})}
				remove={vi.fn()}
			/>,
		);

		await userEvent.click(await screen.findByRole('switch', { name: 'Exclude Comments · div' }));

		expect(
			await screen.findByText('Couldn’t change this excluded element. Try again.'),
		).toBeInTheDocument();
		expect(screen.getByText('#comments')).toBeInTheDocument();
	});
});
