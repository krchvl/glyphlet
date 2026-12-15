// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ProgressBar } from './ProgressBar';

afterEach(() => {
	cleanup();
});

describe('ProgressBar', () => {
	it('renders the indeterminate track with the fill', () => {
		const { container } = render(<ProgressBar />);

		expect(container.querySelector('.gl-progress-bar__fill')).toBeInTheDocument();
		expect(container.firstElementChild).toHaveClass('gl-progress-bar--light');
		expect(container.firstElementChild).toHaveClass('gl-progress-bar--small');
	});

	it('applies the requested tone and size', () => {
		const { container } = render(<ProgressBar tone="dark" size="medium" />);

		expect(container.firstElementChild).toHaveClass('gl-progress-bar--dark');
		expect(container.firstElementChild).toHaveClass('gl-progress-bar--medium');
	});

	it('forwards the class name', () => {
		const { container } = render(<ProgressBar className="custom-class" />);

		expect(container.firstElementChild).toHaveClass('custom-class');
	});

	it('renders a determinate progressbar when a value is provided', () => {
		const { container } = render(<ProgressBar value={42} />);
		const track = container.firstElementChild;

		expect(track).toHaveClass('gl-progress-bar--determinate');
		expect(track).toHaveAttribute('role', 'progressbar');
		expect(track).toHaveAttribute('aria-valuenow', '42');
		expect(track).toHaveAttribute('aria-valuemin', '0');
		expect(track).toHaveAttribute('aria-valuemax', '100');
		expect(container.querySelector('.gl-progress-bar__fill')).toHaveStyle({ width: '42%' });
	});

	it('keeps the indeterminate mode without progressbar semantics by default', () => {
		const { container } = render(<ProgressBar />);

		expect(container.firstElementChild).not.toHaveClass('gl-progress-bar--determinate');
		expect(container.firstElementChild).not.toHaveAttribute('role');
		expect(container.querySelector('.gl-progress-bar__fill')).not.toHaveAttribute('style');
	});
});
