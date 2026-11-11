// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { cleanup } from '@testing-library/react';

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
		getTrigger: () => screen.getByRole('combobox', { name: 'Test select' }),
		getListbox: () => screen.getByRole('listbox', { name: 'Test select' }),
	};
}

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
	cleanup();
});

describe('Select', () => {
	it('renders the selected label and stays closed by default', () => {
		renderSelect();

		expect(screen.getByRole('combobox', { name: 'Test select' })).toHaveTextContent('English');
		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
	});

	it('opens on click and lists all options', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect();

		await user.click(getTrigger());

		expect(getTrigger()).toHaveAttribute('aria-expanded', 'true');
		expect(screen.getAllByRole('option')).toHaveLength(3);
		expect(screen.getByRole('option', { name: 'Russian' })).toBeInTheDocument();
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

	it('closes on Escape and returns focus to the trigger', async () => {
		const user = userEvent.setup();
		const { getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.keyboard('{Escape}');

		expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
		expect(getTrigger()).toHaveFocus();
	});

	it('closes on an outside click without returning focus', async () => {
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

	it('jumps to an option by its first letter when closed navigation is used', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect();

		await user.click(getTrigger());
		await user.keyboard('r');
		await user.keyboard('{Enter}');

		expect(onChange).toHaveBeenCalledWith('ru');
	});

	it('filters options through the search field', async () => {
		const user = userEvent.setup();
		const { onChange, getTrigger } = renderSelect({
			searchable: true,
			searchPlaceholder: 'Search languages',
		});

		await user.click(getTrigger());

		const searchInput = screen.getByRole('textbox', { name: 'Search languages' });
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

		const searchInput = screen.getByRole('textbox');
		await user.type(searchInput, 'klingon');

		expect(screen.queryByRole('option')).not.toBeInTheDocument();
		expect(screen.getByText('No matches')).toBeInTheDocument();
		expect(onChange).not.toHaveBeenCalled();
	});

	it('disables the trigger when disabled', () => {
		renderSelect({ disabled: true });

		expect(screen.getByRole('combobox', { name: 'Test select' })).toBeDisabled();
	});
});
