// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';

import { ProgressIsland } from './ProgressIsland';

describe('ProgressIsland', () => {
	afterEach(cleanup);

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
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-visible', 'true');
	});

	it('hides when there are no active processes', () => {
		render(<ProgressIsland textDownload={null} pageProgress={null} />);

		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-visible', 'false');
	});
});
