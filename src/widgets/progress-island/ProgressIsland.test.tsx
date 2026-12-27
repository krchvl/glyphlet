// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProgressIsland } from './ProgressIsland';

type IslandProps = Parameters<typeof ProgressIsland>[0];

const NO_NOTICE = {
	textDownload: null,
	pageProgress: null,
	textProgress: null,
	textError: null,
	downloadFailure: null,
};

function renderIsland(overrides: Partial<IslandProps> = {}) {
	const onDismissDownloadFailure = vi.fn();
	const element = (next: Partial<IslandProps>) => (
		<ProgressIsland {...NO_NOTICE} onDismissDownloadFailure={onDismissDownloadFailure} {...next} />
	);

	const { rerender } = render(element(overrides));

	return {
		onDismissDownloadFailure,
		renderAgain: (next: Partial<IslandProps>) => rerender(element(next)),
	};
}

describe('ProgressIsland', () => {
	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	it('shows concurrent text and page progress in the same island', () => {
		renderIsland({
			textDownload: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				downloadedBytes: 40,
				totalBytes: 100,
				percentage: 40,
			},
			pageProgress: { phase: 'preparing', sourceLanguage: 'en', targetLanguage: 'fr' },
		});

		expect(screen.getByText('Downloading models')).toBeInTheDocument();
		expect(screen.getByText('English → Spanish')).toBeInTheDocument();
		expect(screen.getByText('40%')).toBeInTheDocument();
		expect(screen.getByText('Preparing page')).toBeInTheDocument();
		expect(document.querySelectorAll('.gl-progress-island__item')).toHaveLength(2);
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
	});

	it('hides when there are no active processes', () => {
		renderIsland();

		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'hidden');
	});

	it('reports a text translation only once it runs longer than the notice delay', () => {
		vi.useFakeTimers();
		const { renderAgain } = renderIsland();

		renderAgain({ textProgress: { sourceLanguage: 'en', targetLanguage: 'ru' } });
		act(() => vi.advanceTimersByTime(299));

		expect(screen.queryByText('Translating text')).not.toBeInTheDocument();
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'hidden');

		act(() => vi.advanceTimersByTime(1));

		expect(screen.getByText('Translating text')).toBeInTheDocument();
		expect(screen.getByText('English → Russian')).toBeInTheDocument();
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');

		renderAgain({ textProgress: null });

		expect(screen.queryByText('Translating text')).not.toBeInTheDocument();
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'hidden');
	});

	it('restarts the notice delay for every new text translation', () => {
		vi.useFakeTimers();
		const { renderAgain } = renderIsland();
		const pair = { sourceLanguage: 'en', targetLanguage: 'ru' };

		renderAgain({ textProgress: pair });
		act(() => vi.advanceTimersByTime(200));
		renderAgain({ textProgress: null });
		renderAgain({ textProgress: pair });
		act(() => vi.advanceTimersByTime(299));

		expect(screen.queryByText('Translating text')).not.toBeInTheDocument();

		act(() => vi.advanceTimersByTime(1));

		expect(screen.getByText('Translating text')).toBeInTheDocument();
	});

	it('reports a failed text translation with its message', () => {
		renderIsland({ textError: 'This language pair is not available.' });

		const item = screen.getByRole('alert');

		expect(item).toHaveTextContent('Translation failed');
		expect(item).toHaveTextContent('This language pair is not available.');
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-error', 'true');
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
	});

	it('lets a failed text translation be dismissed until its error state clears', () => {
		vi.useFakeTimers();
		const { renderAgain } = renderIsland({ textError: 'This language pair is not available.' });

		fireEvent.click(screen.getByRole('button', { name: 'Dismiss "Translation failed"' }));

		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'hidden');

		act(() => vi.advanceTimersByTime(220));

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();

		renderAgain({ textError: 'This language pair is not available.' });

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();

		renderAgain({ textError: null });
		renderAgain({ textError: 'The translation took too long.' });

		expect(screen.getByRole('alert')).toHaveTextContent('The translation took too long.');
	});

	it('keeps showing a running download when the error next to it is dismissed', () => {
		vi.useFakeTimers();
		const download = {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			downloadedBytes: 40,
			totalBytes: 100,
			percentage: 40,
		};
		renderIsland({ textError: 'Translation timed out.', textDownload: download });

		fireEvent.click(screen.getByRole('button', { name: 'Dismiss "Translation failed"' }));
		act(() => vi.advanceTimersByTime(220));

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.getByText('Downloading models')).toBeInTheDocument();
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
	});

	it('reports a failed model download until it is dismissed', () => {
		const { onDismissDownloadFailure } = renderIsland({
			downloadFailure: {
				title: 'error.downloadFailedTitle',
				sourceLanguage: 'en',
				targetLanguage: 'ru',
			},
		});

		const item = screen.getByRole('alert');

		expect(item).toHaveTextContent('Model download failed');
		expect(item).toHaveTextContent('English → Russian');
		expect(screen.queryByText('Downloading models')).not.toBeInTheDocument();

		vi.useFakeTimers();
		fireEvent.click(screen.getByRole('button', { name: 'Dismiss "Model download failed"' }));

		expect(onDismissDownloadFailure).not.toHaveBeenCalled();
		expect(item).toHaveClass('gl-progress-island__item--leaving');
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'hidden');

		act(() => vi.advanceTimersByTime(220));

		expect(onDismissDownloadFailure).toHaveBeenCalledTimes(1);
	});

	it('does not dismiss a report that replaced the one being dismissed', () => {
		vi.useFakeTimers();
		const { onDismissDownloadFailure, renderAgain } = renderIsland({
			downloadFailure: {
				title: 'error.downloadFailedTitle',
				sourceLanguage: 'en',
				targetLanguage: 'ru',
			},
		});

		fireEvent.click(screen.getByRole('button', { name: 'Dismiss "Model download failed"' }));

		renderAgain({
			downloadFailure: {
				title: 'error.modelsAlreadyDownloaded',
				sourceLanguage: 'en',
				targetLanguage: 'ru',
			},
		});
		act(() => vi.advanceTimersByTime(220));

		expect(onDismissDownloadFailure).not.toHaveBeenCalled();
		expect(screen.getByRole('alert')).not.toHaveClass('gl-progress-island__item--leaving');
	});

	it('reports a problem found before a download starts with its own title', () => {
		renderIsland({
			downloadFailure: {
				title: 'error.modelsAlreadyDownloaded',
				sourceLanguage: 'en',
				targetLanguage: 'ru',
			},
		});

		const item = screen.getByRole('alert');

		expect(item).toHaveTextContent('Models already downloaded');
		expect(item).toHaveTextContent('English → Russian');
	});

	it('shows an error together with a running download', () => {
		renderIsland({
			textError: 'The translation took too long.',
			textDownload: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				downloadedBytes: 40,
				totalBytes: 100,
				percentage: 40,
			},
		});

		expect(screen.getByText('Translation failed')).toBeInTheDocument();
		expect(screen.getByText('Downloading models')).toBeInTheDocument();
		expect(document.querySelectorAll('.gl-progress-island__item')).toHaveLength(2);
	});

	it('expands again when a new process starts', () => {
		vi.useFakeTimers();
		const { renderAgain } = renderIsland({
			textDownload: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				downloadedBytes: 40,
				totalBytes: 100,
				percentage: 40,
			},
		});

		act(() => vi.advanceTimersByTime(2400));
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute(
			'data-state',
			'collapsed',
		);

		renderAgain({});
		renderAgain({
			textDownload: {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				downloadedBytes: 0,
				totalBytes: 100,
				percentage: 0,
			},
		});

		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
	});
});
