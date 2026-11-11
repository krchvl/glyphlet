// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Select } from './Select';
import type { SelectOption } from './Select';

const options: SelectOption[] = [
	{ value: 'en', label: 'English' },
	{ value: 'de', label: 'German' },
	{ value: 'ru', label: 'Russian' },
];

function renderSelect(overrides: Partial<Parameters<typeof Select>[0]> = {}) {
	const onChange = vi.fn();

	render(
		<Select
			value="en"
			options={options}
			onChange={onChange}
			ariaLabel="Test select"
			{...overrides}
		/>,
	);

	return {
		onChange,
		getTrigger: () => screen.getByRole('button', { name: 'Test select' }),
		getListbox: () => screen.getByRole('listbox'),
	};
}

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

	// jsdom has no innerText; Headless UI typeahead matches on it.
	Object.defineProperty(HTMLElement.prototype, 'innerText', {
		get() {
			return this.textContent;
		},
		configurable: true,
	});
});

afterEach(() => {
	cleanup();
});

describe('Select', () => {
	it('renders the selected label and stays closed by default', () => {
		renderSelect();

		expect(screen.getByRole('button', { name: 'Test select' })).toHaveTextContent('English');
		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
	});

	it('exposes listbox semantics while open', async () => {
		const user = userEvent.setup();
		const { getTrigger, getListbox } = renderSelect();

		expect(getTrigger()).toHaveAttribute('aria-haspopup', 'listbox');
		expect(getTrigger()).not.toHaveAttribute('aria-controls');

		await user.click(getTrigger());

		expect(getTrigger()).toHaveAttribute('aria-expanded', 'true');
		expect(getTrigger()).toHaveAttribute('aria-controls', getListbox().id);
		expect(getListbox()).toHaveAttribute('aria-label', 'Test select');
		expect(screen.getAllByRole('option')).toHaveLength(3);
	});

	it('selects an option on click and closes', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.click(screen.getByRole('option', { name: 'German' }));

		expect(onChange).toHaveBeenCalledWith('de');
		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
	});

	it('marks the selected option with aria-selected', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect();

		await user.click(getTrigger());

		expect(screen.getByRole('option', { name: 'English' })).toHaveAttribute(
			'aria-selected',
			'true',
		);
		expect(screen.getByRole('option', { name: 'German' })).toHaveAttribute(
			'aria-selected',
			'false',
		);
	});

	it('highlights the active option with data-focus', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.keyboard('{ArrowDown}');

		expect(screen.getByRole('option', { name: 'German' })).toHaveAttribute('data-focus');
		expect(screen.getByRole('option', { name: 'English' })).not.toHaveAttribute('data-focus');
	});

	it('opens with ArrowDown and selects with ArrowDown plus Enter', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect();

		getTrigger().focus();
		await user.keyboard('{ArrowDown}');

		expect(screen.getByRole('listbox')).toBeInTheDocument();

		await user.keyboard('{ArrowDown}');
		await user.keyboard('{Enter}');

		expect(onChange).toHaveBeenCalledWith('de');
	});

	it('navigates to the edges with Home and End', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.keyboard('{End}');
		await user.keyboard('{Enter}');

		expect(onChange).toHaveBeenCalledWith('ru');

		await user.click(getTrigger());
		await user.keyboard('{Home}');
		await user.keyboard('{Enter}');

		expect(onChange).toHaveBeenCalledWith('en');
	});

	it('closes on Escape and returns focus to the trigger', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.keyboard('{Escape}');

		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
		expect(getTrigger()).toHaveFocus();
	});

	it('closes on an outside click', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.click(document.body);

		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
	});

	it('closes on toggle click on the trigger', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.click(getTrigger());

		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
	});

	it('jumps to an option by its first letter', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.keyboard('r');
		await user.keyboard('{Enter}');

		expect(onChange).toHaveBeenCalledWith('ru');
	});

	it('closes on Tab without changing the selection', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.keyboard('{ArrowDown}');
		await user.keyboard('{Tab}');

		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('skips disabled options during keyboard navigation', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect({
			options: [
				{ value: 'en', label: 'English' },
				{ value: 'de', label: 'German', disabled: true },
				{ value: 'ru', label: 'Russian' },
			],
		});

		await user.click(getTrigger());
		await user.keyboard('{ArrowDown}');

		expect(screen.getByRole('option', { name: 'Russian' })).toHaveAttribute('data-focus');
		expect(screen.getByRole('option', { name: 'German' })).toHaveAttribute('aria-disabled', 'true');

		await user.click(screen.getByRole('option', { name: 'German' }));

		expect(onChange).not.toHaveBeenCalled();
	});

	it('disables the trigger when disabled', () => {
		renderSelect({ disabled: true });

		expect(screen.getByRole('button', { name: 'Test select' })).toBeDisabled();
	});

	it('focuses the search field after opening and filters options', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect({
			searchable: true,
			searchPlaceholder: 'Search languages',
		});

		await user.click(getTrigger());

		const searchInput = screen.getByRole('combobox', { name: 'Search languages' });
		expect(searchInput).toHaveFocus();

		await user.type(searchInput, 'rus');

		expect(screen.getAllByRole('option')).toHaveLength(1);
		expect(screen.getByRole('option', { name: 'Russian' })).toBeInTheDocument();

		await user.keyboard('{Enter}');

		expect(onChange).toHaveBeenCalledWith('ru');
	});

	it('shows a no-results entry when the search matches nothing', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect({ searchable: true });

		await user.click(getTrigger());

		const searchInput = screen.getByRole('combobox');
		await user.type(searchInput, 'klingon');

		expect(screen.queryByRole('option')).not.toBeInTheDocument();
		expect(screen.getByText('No matches')).toBeInTheDocument();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('closes on Tab without changing the selection in searchable mode', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect({ searchable: true });

		await user.click(getTrigger());
		await user.keyboard('German');
		await user.keyboard('{Tab}');

		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('resets the search query after closing and reopening', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect({ searchable: true });

		await user.click(getTrigger());
		await user.type(screen.getByRole('combobox'), 'ru');
		await user.keyboard('{Escape}');
		await user.click(getTrigger());

		expect(screen.getAllByRole('option')).toHaveLength(3);
	});

	it('keeps the closed trigger reachable by keyboard in searchable mode', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect({ searchable: true });

		await user.tab();

		expect(getTrigger()).toHaveFocus();
	});
});
