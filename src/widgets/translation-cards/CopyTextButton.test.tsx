// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CopyTextButton } from './CopyTextButton';

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('CopyTextButton', () => {
	it('copies the given text to the clipboard', async () => {
		const user = userEvent.setup();

		render(<CopyTextButton text="Welcome to Glyphlet!" label="Copy text" />);
		await user.click(screen.getByRole('button', { name: 'Copy text' }));

		await expect(navigator.clipboard.readText()).resolves.toBe('Welcome to Glyphlet!');
	});

	it('switches to the copied state and resets after a timeout', async () => {
		vi.useFakeTimers();
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText },
			configurable: true,
		});

		render(<CopyTextButton text="Welcome" label="Copy text" />);
		const button = screen.getByRole('button', { name: 'Copy text' });

		expect(button.querySelector('.lucide-copy')).toBeInTheDocument();

		fireEvent.click(button);
		await act(async () => {});

		expect(button.querySelector('.lucide-check')).toBeInTheDocument();

		act(() => {
			vi.advanceTimersByTime(1500);
		});

		expect(button.querySelector('.lucide-copy')).toBeInTheDocument();
	});

	it('keeps the copy state when the clipboard write fails', async () => {
		const writeText = vi.fn().mockRejectedValue(new Error('document not focused'));
		Object.defineProperty(navigator, 'clipboard', {
			value: { writeText },
			configurable: true,
		});

		render(<CopyTextButton text="Welcome" label="Copy text" />);
		const button = screen.getByRole('button', { name: 'Copy text' });

		fireEvent.click(button);

		expect(writeText).toHaveBeenCalledWith('Welcome');
		expect(button.querySelector('.lucide-copy')).toBeInTheDocument();
	});
});
