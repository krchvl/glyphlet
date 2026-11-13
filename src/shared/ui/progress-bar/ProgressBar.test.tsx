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
});
