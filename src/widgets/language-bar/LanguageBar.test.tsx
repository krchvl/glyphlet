// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LanguageBar } from './LanguageBar';

const sourceOptions = [{ value: 'ru', label: 'Russian' }];
const targetOptions = [{ value: 'en', label: 'English' }];

function renderLanguageBar(overrides = {}) {
	const onSwap = vi.fn();

	render(
		<LanguageBar
			sourceValue="ru"
			targetValue="en"
			sourceOptions={sourceOptions}
			targetOptions={targetOptions}
			onSourceChange={() => {}}
			onTargetChange={() => {}}
			onSwap={onSwap}
			{...overrides}
		/>,
	);

	return { onSwap, getSwapButton: () => screen.getByRole('button', { name: 'Swap languages' }) };
}

afterEach(() => {
	cleanup();
});

describe('LanguageBar', () => {
	it('reports the swap on click', async () => {
		const user = userEvent.setup();
		const { onSwap, getSwapButton } = renderLanguageBar();

		await user.click(getSwapButton());

		expect(onSwap).toHaveBeenCalledTimes(1);
	});

	it('plays the arrows-spread animation on swap', async () => {
		const user = userEvent.setup();
		const { getSwapButton } = renderLanguageBar();

		expect(document.querySelector('.gl-swap-icon--animate')).not.toBeInTheDocument();

		await user.click(getSwapButton());

		expect(document.querySelector('.gl-swap-icon--animate')).toBeInTheDocument();

		await user.click(getSwapButton());

		expect(document.querySelector('.gl-swap-icon--animate')).toBeInTheDocument();
	});

	it('does not animate before the first swap', () => {
		renderLanguageBar();

		expect(document.querySelector('.gl-swap-icon')).toBeInTheDocument();
		expect(document.querySelector('.gl-swap-icon--animate')).not.toBeInTheDocument();
	});
});
