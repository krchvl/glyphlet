// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { IconButton } from './IconButton';

afterEach(() => {
	cleanup();
});

describe('IconButton', () => {
	it('renders the icon with an accessible label', () => {
		render(<IconButton icon={<span>i</span>} label="Settings" />);

		expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Settings' })).not.toHaveAttribute('data-active');
	});

	it('reflects the active state through aria-pressed and data-active', () => {
		render(<IconButton icon={<span>i</span>} label="Pin popup" active />);

		const button = screen.getByRole('button', { name: 'Pin popup' });

		expect(button).toHaveAttribute('aria-pressed', 'true');
		expect(button).toHaveAttribute('data-active');
	});

	it('toggles through the consumer onClick', async () => {
		const user = userEvent.setup();
		const onClick = vi.fn();

		render(<IconButton icon={<span>i</span>} label="Pin popup" onClick={onClick} />);
		await user.click(screen.getByRole('button', { name: 'Pin popup' }));

		expect(onClick).toHaveBeenCalledTimes(1);
	});

	it('flips the tooltip placement above the icon when requested', () => {
		render(<IconButton icon={<span>i</span>} label="Copy text" tooltipPlacement="top" />);

		expect(screen.getByRole('button', { name: 'Copy text' })).toHaveClass(
			'gl-icon-button--tooltip-top',
		);
	});
});
