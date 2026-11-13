// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { LanguageBar } from './LanguageBar';
import type { LanguageOption } from '@/shared/languages';

const sourceOptions: LanguageOption[] = [
	{ value: 'ru', label: 'Russian' },
	{ value: 'de', label: 'German' },
];

const targetOptions: LanguageOption[] = [
	{ value: 'en', label: 'English' },
	{ value: 'es', label: 'Spanish' },
];

function renderLanguageBar(overrides = {}) {
	const onSourceChange = vi.fn();
	const onTargetChange = vi.fn();
	const onSwap = vi.fn();

	render(
		<LanguageBar
			sourceValue="ru"
			targetValue="en"
			sourceOptions={sourceOptions}
			targetOptions={targetOptions}
			onSourceChange={onSourceChange}
			onTargetChange={onTargetChange}
			onSwap={onSwap}
			{...overrides}
		/>,
	);

	return {
		onSourceChange,
		onTargetChange,
		onSwap,
		getSourceChip: () => screen.getByRole('button', { name: 'Source language' }),
		getTargetChip: () => screen.getByRole('button', { name: 'Target language' }),
		getSwapButton: () => screen.getByRole('button', { name: 'Swap languages' }),
	};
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

describe('LanguageBar', () => {
	it('opens the source picker over the content and closes it on Escape', async () => {
		const user = userEvent.setup();
		const { getSourceChip } = renderLanguageBar();

		expect(document.querySelector('.gl-language-picker')).not.toHaveClass(
			'gl-language-picker--open',
		);

		await user.click(getSourceChip());

		expect(screen.getByRole('dialog', { name: 'Choose source language' })).toBeInTheDocument();
		expect(document.querySelector('.gl-language-picker')).toHaveClass('gl-language-picker--open');

		await user.type(screen.getByRole('combobox', { name: 'Search languages' }), '{Escape}');

		expect(document.querySelector('.gl-language-picker')).not.toHaveClass(
			'gl-language-picker--open',
		);
	});

	it('reports the source pick from the picker', async () => {
		const user = userEvent.setup();
		const { onSourceChange, getSourceChip } = renderLanguageBar();

		await user.click(getSourceChip());
		await user.click(screen.getByRole('option', { name: 'German' }));

		expect(onSourceChange).toHaveBeenCalledWith('de');
		expect(document.querySelector('.gl-language-picker')).not.toHaveClass(
			'gl-language-picker--open',
		);
	});

	it('reports the target pick from its own picker', async () => {
		const user = userEvent.setup();
		const { onTargetChange, getTargetChip } = renderLanguageBar();

		await user.click(getTargetChip());

		expect(screen.getByRole('dialog', { name: 'Choose target language' })).toBeInTheDocument();

		await user.click(screen.getByRole('option', { name: 'Spanish' }));

		expect(onTargetChange).toHaveBeenCalledWith('es');
		expect(document.querySelector('.gl-language-picker')).not.toHaveClass(
			'gl-language-picker--open',
		);
	});

	it('reports the swap on click', async () => {
		const user = userEvent.setup();
		const { onSwap, getSwapButton } = renderLanguageBar();

		await user.click(getSwapButton());

		expect(onSwap).toHaveBeenCalledTimes(1);
	});

	it('disables the language already chosen on the opposite side', async () => {
		const user = userEvent.setup();
		const { onSourceChange, getSourceChip } = renderLanguageBar({
			sourceOptions: [
				{ value: 'ru', label: 'Russian' },
				{ value: 'en', label: 'English' },
			],
		});

		await user.click(getSourceChip());

		const english = screen.getByRole('option', { name: 'English' });

		expect(english).toHaveAttribute('aria-disabled', 'true');

		await user.click(english);

		expect(onSourceChange).not.toHaveBeenCalled();
	});

	it('plays the arrows-spread animation on swap', async () => {
		const user = userEvent.setup();
		const { getSwapButton } = renderLanguageBar();

		expect(document.querySelector('.gl-swap-icon--animate')).not.toBeInTheDocument();

		await user.click(getSwapButton());

		expect(document.querySelector('.gl-swap-icon--animate')).toBeInTheDocument();
	});

	it('disables the swap control when the reverse pair is unavailable', () => {
		const { getSwapButton } = renderLanguageBar({ swapDisabled: true });

		expect(getSwapButton()).toBeDisabled();
	});
});
