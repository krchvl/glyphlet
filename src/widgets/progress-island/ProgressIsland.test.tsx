// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProgressIsland } from './ProgressIsland';

describe('ProgressIsland', () => {
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it('shows concurrent text and page progress in the same island', () => {
		render(
			<ProgressIsland
				textDownload={{
					sourceLanguage: 'en',
					targetLanguage: 'es',
					downloadedBytes: 40,
					totalBytes: 100,
					percentage: 40,
				}}
				pageProgress={{
					phase: 'preparing',
					sourceLanguage: 'en',
					targetLanguage: 'fr',
				}}
			/>,
		);

		expect(screen.getByText('Downloading models')).toBeInTheDocument();
		expect(screen.getByText('English → Spanish')).toBeInTheDocument();
		expect(screen.getByText('40%')).toBeInTheDocument();
		expect(screen.getByText('Preparing page')).toBeInTheDocument();
		expect(document.querySelectorAll('.gl-progress-island__item')).toHaveLength(2);
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
	});

	it('hides when there are no active processes', () => {
		render(<ProgressIsland textDownload={null} pageProgress={null} />);

		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'hidden');
	});

	it('expands again when a new process starts', () => {
		vi.useFakeTimers();
		const { rerender } = render(
			<ProgressIsland
				textDownload={{
					sourceLanguage: 'en',
					targetLanguage: 'es',
					downloadedBytes: 40,
					totalBytes: 100,
					percentage: 40,
				}}
				pageProgress={null}
			/>,
		);

		act(() => vi.advanceTimersByTime(2400));
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute(
			'data-state',
			'collapsed',
		);

		rerender(<ProgressIsland textDownload={null} pageProgress={null} />);
		rerender(
			<ProgressIsland
				textDownload={{
					sourceLanguage: 'en',
					targetLanguage: 'es',
					downloadedBytes: 0,
					totalBytes: 100,
					percentage: 0,
				}}
				pageProgress={null}
			/>,
		);

		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
	});
});
