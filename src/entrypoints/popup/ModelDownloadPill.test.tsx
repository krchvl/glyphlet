// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ModelDownloadPill } from './ModelDownloadPill';

afterEach(cleanup);

describe('ModelDownloadPill', () => {
	it('names the language pair and shows determinate progress', () => {
		render(
			<ModelDownloadPill
				progress={{
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					downloadedBytes: 50,
					totalBytes: 100,
					percentage: 50,
				}}
			/>,
		);

		expect(screen.getByText('Downloading English → Russian…')).toBeInTheDocument();
		expect(screen.getByText('50%')).toBeInTheDocument();
		expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
	});

	it('shows an indeterminate bar when the total size is unknown', () => {
		render(
			<ModelDownloadPill
				progress={{
					sourceLanguage: 'uk',
					targetLanguage: 'es',
					downloadedBytes: 0,
				}}
			/>,
		);

		expect(screen.getByText('Downloading Ukrainian → Spanish…')).toBeInTheDocument();
		expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
		expect(screen.queryByText(/%/)).not.toBeInTheDocument();
	});
});
