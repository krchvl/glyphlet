// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { LanguagePicker } from './LanguagePicker';
import type { LanguageOption } from '@/shared/languages';

const options: LanguageOption[] = [
	{ value: 'en', label: 'English' },
	{ value: 'de', label: 'German' },
	{ value: 'ru', label: 'Russian' },
];

function renderPicker(overrides = {}) {
	const onPick = vi.fn();
	const onClose = vi.fn();

	render(
		<LanguagePicker
			open
			value="en"
			options={options}
			onPick={onPick}
			onClose={onClose}
			ariaLabel="Choose language"
			{...overrides}
		/>,
	);

	return { onPick, onClose };
}

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();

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

describe('LanguagePicker', () => {
	it('renders the search field, the language list and the info pane', () => {
		renderPicker();

		expect(screen.getByRole('dialog', { name: 'Choose language' })).toBeInTheDocument();
		expect(screen.getByRole('combobox', { name: 'Search languages' })).toBeInTheDocument();
		expect(screen.getAllByRole('option')).toHaveLength(3);
		expect(screen.getByTestId('language-info')).toHaveTextContent('English');
	});

	it('filters options through the search field', async () => {
		const user = userEvent.setup();
		renderPicker();

		await user.type(screen.getByRole('combobox', { name: 'Search languages' }), 'rus');

		expect(screen.getAllByRole('option')).toHaveLength(1);
	});

	it('shows a no-results entry when the search matches nothing', async () => {
		const user = userEvent.setup();
		renderPicker();

		await user.type(screen.getByRole('combobox', { name: 'Search languages' }), 'klingon');

		expect(screen.queryByRole('option')).not.toBeInTheDocument();
		expect(screen.getByText('No matches')).toBeInTheDocument();
	});

	it('updates the info pane for the highlighted option', async () => {
		renderPicker();

		expect(screen.getByTestId('language-info')).toHaveTextContent('English');

		// Headless UI tracks the pointer and only moves the highlight when the
		// mouse actually travels between events.
		const option = screen.getByRole('option', { name: 'Russian' });
		fireEvent.mouseMove(option, { clientX: 10, clientY: 10 });
		fireEvent.mouseMove(option, { clientX: 11, clientY: 10 });

		expect(screen.getByTestId('language-info')).toHaveTextContent('Russian');
		expect(screen.getByTestId('language-info')).toHaveTextContent('Русский');
		expect(screen.getByTestId('language-info')).toHaveTextContent('ru');
	});

	it('shows the script and the local-processing line', () => {
		renderPicker();

		expect(screen.getByTestId('language-info')).toHaveTextContent('Latin');

		// The direction chips follow the highlighted language.
		const option = screen.getByRole('option', { name: 'Russian' });
		fireEvent.mouseMove(option, { clientX: 10, clientY: 10 });
		fireEvent.mouseMove(option, { clientX: 11, clientY: 10 });

		expect(screen.getByTestId('language-info')).toHaveTextContent('Cyrillic');
	});

	it('shows a model status card for the highlighted pair when known', () => {
		renderPicker({
			side: 'source',
			oppositeValue: 'de',
			pairStatuses: {
				'en>de': {
					sourceLanguage: 'en',
					targetLanguage: 'de',
					ready: false,
					status: 'not_installed',
					downloadBytes: 36_700_160,
				},
				'ru>de': {
					sourceLanguage: 'ru',
					targetLanguage: 'de',
					ready: true,
					status: 'installed',
					installedAt: Date.UTC(2026, 0, 15),
					installedBytes: 36_700_160,
					downloadBytes: 36_700_160,
				},
			},
		});

		expect(screen.getByTestId('language-info')).toHaveTextContent('Available');
		expect(screen.getByTestId('language-info')).toHaveTextContent('35 MB to download');
		expect(screen.getByTestId('language-info').querySelector('.gl-language-info__dot')).toHaveClass(
			'gl-language-info__dot--pending',
		);

		// The card follows the highlighted option and the pair direction.
		const option = screen.getByRole('option', { name: 'Russian' });
		fireEvent.mouseMove(option, { clientX: 10, clientY: 10 });
		fireEvent.mouseMove(option, { clientX: 11, clientY: 10 });

		expect(screen.getByTestId('language-info')).toHaveTextContent('Installed');
		expect(screen.getByTestId('language-info')).toHaveTextContent('Downloaded Jan 15, 2026');
		expect(screen.getByTestId('language-info')).toHaveTextContent('35 MB on this device');
		expect(screen.getByTestId('language-info').querySelector('.gl-language-info__dot')).toHaveClass(
			'gl-language-info__dot--installed',
		);
	});

	it('shows the loaded state for a pair whose models are in memory', () => {
		renderPicker({
			side: 'source',
			oppositeValue: 'de',
			pairStatuses: {
				'en>de': {
					sourceLanguage: 'en',
					targetLanguage: 'de',
					ready: true,
					status: 'loaded',
					installedAt: Date.UTC(2026, 0, 15),
					installedBytes: 36_700_160,
				},
			},
		});

		expect(screen.getByTestId('language-info')).toHaveTextContent('Loaded');
		expect(screen.getByTestId('language-info')).toHaveTextContent('Downloaded Jan 15, 2026');
		expect(screen.getByTestId('language-info')).toHaveTextContent('35 MB on this device');
		expect(screen.getByTestId('language-info').querySelector('.gl-language-info__dot')).toHaveClass(
			'gl-language-info__dot--loaded',
		);
	});

	it('keeps the static availability line when the pair status is unknown', () => {
		renderPicker();

		expect(screen.getByTestId('language-info')).toHaveTextContent('Available');
		expect(screen.getByTestId('language-info').querySelector('.gl-language-info__dot')).toHaveClass(
			'gl-language-info__dot--pending',
		);
		expect(screen.queryByText('Installed')).not.toBeInTheDocument();
	});

	it('marks downloaded languages with a download icon in the list', () => {
		renderPicker({
			pairStatuses: {
				'en>de': {
					sourceLanguage: 'en',
					targetLanguage: 'de',
					ready: true,
					status: 'installed',
				},
				'ru>de': {
					sourceLanguage: 'ru',
					targetLanguage: 'de',
					ready: false,
					status: 'not_installed',
				},
			},
		});

		expect(
			screen
				.getByRole('option', { name: 'English' })
				.querySelector('.gl-language-picker__option-download'),
		).not.toBeNull();
		expect(
			screen
				.getByRole('option', { name: 'Russian' })
				.querySelector('.gl-language-picker__option-download'),
		).toBeNull();
		expect(
			screen
				.getByRole('option', { name: 'German' })
				.querySelector('.gl-language-picker__option-download'),
		).not.toBeNull();
	});

	it('picks a language on click', async () => {
		const user = userEvent.setup();
		const { onPick } = renderPicker();

		await user.click(screen.getByRole('option', { name: 'German' }));

		expect(onPick).toHaveBeenCalledWith('de');
	});

	it('reports closing on Escape', async () => {
		const user = userEvent.setup();
		const { onClose } = renderPicker();

		await user.type(screen.getByRole('combobox', { name: 'Search languages' }), '{Escape}');

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('reports closing through the close button', async () => {
		const user = userEvent.setup();
		const { onClose } = renderPicker();

		await user.click(screen.getByRole('button', { name: 'Close' }));

		// The button click also registers as an outside click for the Combobox,
		// so the close signal arrives through both paths.
		expect(onClose).toHaveBeenCalled();
	});

	it('fires a mousemove highlight for keyboard navigation', async () => {
		const user = userEvent.setup();
		renderPicker();

		const input = screen.getByRole('combobox', { name: 'Search languages' });
		await user.type(input, '{ArrowDown}');

		expect(screen.getByRole('option', { name: 'German' })).toHaveAttribute('data-focus');
	});
});

describe('LanguagePicker focus lifecycle', () => {
	it('restores focus to the previously focused element when the picker closes', async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });

		const { rerender } = render(
			<>
				<button type="button">Trigger</button>
				<LanguagePicker
					open={false}
					value="en"
					options={options}
					onPick={vi.fn()}
					onClose={vi.fn()}
					ariaLabel="Choose language"
				/>
			</>,
		);

		const trigger = screen.getByRole('button', { name: 'Trigger' });
		await user.click(trigger);

		rerender(
			<>
				<button type="button">Trigger</button>
				<LanguagePicker
					open
					value="en"
					options={options}
					onPick={vi.fn()}
					onClose={vi.fn()}
					ariaLabel="Choose language"
				/>
			</>,
		);

		await user.type(screen.getByRole('combobox', { name: 'Search languages' }), 'a');

		rerender(
			<>
				<button type="button">Trigger</button>
				<LanguagePicker
					open={false}
					value="en"
					options={options}
					onPick={vi.fn()}
					onClose={vi.fn()}
					ariaLabel="Choose language"
				/>
			</>,
		);

		// The restore retries past Headless's close-time refocus.
		await new Promise((resolve) => setTimeout(resolve, 120));

		expect(trigger).toHaveFocus();
	});

	it('locks Tab inside the picker while it is open', async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });

		render(
			<>
				<button type="button">Outside</button>
				<LanguagePicker
					open
					value="en"
					options={options}
					onPick={vi.fn()}
					onClose={vi.fn()}
					ariaLabel="Choose language"
				/>
			</>,
		);

		const close = screen.getByRole('button', { name: 'Close' });

		await user.click(close);

		await user.tab();

		expect(screen.getByRole('combobox', { name: 'Search languages' })).toHaveFocus();

		await user.tab();

		expect(close).toHaveFocus();
		expect(screen.getByRole('button', { name: 'Outside' })).not.toHaveFocus();
	});
});
