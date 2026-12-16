// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Button } from './Button';

afterEach(() => {
	cleanup();
});

describe('Button', () => {
	it('renders its label', () => {
		render(<Button>Translate page</Button>);

		expect(screen.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		expect(screen.getByRole('button')).toHaveClass('gl-button--primary');
	});

	it('applies the secondary variant class', () => {
		render(<Button variant="secondary">Cancel</Button>);

		expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('gl-button--secondary');
	});

	it('applies the danger variant class', () => {
		render(<Button variant="danger">Delete</Button>);

		expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('gl-button--danger');
	});

	it('applies the full-width class', () => {
		render(<Button fullWidth>Translate page</Button>);

		expect(screen.getByRole('button')).toHaveClass('gl-button--full-width');
	});

	it('disables the button while loading', () => {
		render(<Button loading>Translate page</Button>);

		expect(screen.getByRole('button', { name: 'Translate page' })).toBeDisabled();
	});

	it('keeps an explicitly disabled button disabled', () => {
		render(<Button disabled>Translate page</Button>);

		expect(screen.getByRole('button', { name: 'Translate page' })).toBeDisabled();
	});

	it('reports clicks when enabled', async () => {
		const user = userEvent.setup();
		const onClick = vi.fn();

		render(<Button onClick={onClick}>Translate page</Button>);
		await user.click(screen.getByRole('button', { name: 'Translate page' }));

		expect(onClick).toHaveBeenCalledTimes(1);
	});

	it('does not report clicks while loading', async () => {
		const user = userEvent.setup();
		const onClick = vi.fn();

		render(
			<Button loading onClick={onClick}>
				Translate page
			</Button>,
		);
		await user.click(screen.getByRole('button', { name: 'Translate page' }));

		expect(onClick).not.toHaveBeenCalled();
	});
});
