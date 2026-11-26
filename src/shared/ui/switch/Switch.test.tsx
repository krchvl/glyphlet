// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Switch } from './Switch';

afterEach(() => {
	cleanup();
});

describe('Switch', () => {
	it('announces its position through the switch role', () => {
		render(<Switch checked={false} label="Turn on Glyphlet Surfing" onChange={() => {}} />);

		const control = screen.getByRole('switch', { name: 'Turn on Glyphlet Surfing' });

		expect(control).toHaveAttribute('aria-checked', 'false');
		expect(control).not.toHaveAttribute('aria-busy');
	});

	it('reports the position the user moved it to', async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();

		render(<Switch checked={false} label="Built-in phrases" onChange={onChange} />);
		await user.click(screen.getByRole('switch', { name: 'Built-in phrases' }));

		expect(onChange).toHaveBeenCalledWith(true);
	});

	it('keeps a checked switch on a keyboard toggle', async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();

		render(<Switch checked label="Built-in phrases" onChange={onChange} />);
		screen.getByRole('switch', { name: 'Built-in phrases' }).focus();
		await user.keyboard(' ');

		expect(onChange).toHaveBeenCalledWith(false);
	});

	it('refuses to move while the write is in flight', async () => {
		const user = userEvent.setup();
		const onChange = vi.fn();

		render(<Switch checked={false} label="Built-in phrases" busy onChange={onChange} />);

		const control = screen.getByRole('switch', { name: 'Built-in phrases' });

		expect(control).toHaveAttribute('aria-busy', 'true');
		expect(control).toBeDisabled();

		await user.click(control);

		expect(onChange).not.toHaveBeenCalled();
		expect(control).toHaveAttribute('aria-checked', 'false');
	});
});
