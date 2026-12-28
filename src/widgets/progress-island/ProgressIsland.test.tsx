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
	languageNotice: null,
};

function renderIsland(overrides: Partial<IslandProps> = {}) {
	const onDismissDownloadFailure = vi.fn();
	const onDismissLanguageNotice = vi.fn();
	const element = (next: Partial<IslandProps>) => (
		<ProgressIsland
			{...NO_NOTICE}
			onDismissDownloadFailure={onDismissDownloadFailure}
			onDismissLanguageNotice={onDismissLanguageNotice}
			{...next}
		/>
	);

	const { rerender } = render(element(overrides));

	return {
		onDismissDownloadFailure,
		onDismissLanguageNotice,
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

	it('confirms a completed interface-language change', () => {
		renderIsland({ languageNotice: 'de' });

		const item = screen.getByRole('status');

		expect(item).toHaveTextContent('Interface language changed');
		expect(item).toHaveTextContent('Deutsch');
		// A completed change is not busy: the item is a status, not a progress row.
		expect(item).not.toHaveAttribute('aria-busy');
		expect(document.querySelector('.gl-progress-bar')).toBeNull();
		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-notice', 'true');
		expect(document.querySelector('.gl-progress-island-slot')).toHaveAttribute('data-raised');
	});

	it('drops the language confirmation after it has been readable', () => {
		vi.useFakeTimers();
		const { onDismissLanguageNotice, renderAgain } = renderIsland({ languageNotice: 'de' });

		act(() => vi.advanceTimersByTime(2199));

		expect(screen.getByText('Interface language changed')).toBeInTheDocument();

		act(() => vi.advanceTimersByTime(1));

		// The removal starts with the leaving transition, so the caller clears the
		// notice only once it has played.
		expect(document.querySelector('.gl-progress-island__item--leaving')).not.toBeNull();

		act(() => vi.advanceTimersByTime(220));

		expect(onDismissLanguageNotice).toHaveBeenCalledTimes(1);

		renderAgain({ languageNotice: null });

		expect(screen.queryByText('Interface language changed')).toBeNull();
		expect(document.querySelector('.gl-progress-island-slot')).not.toHaveAttribute('data-raised');
	});

	it('lets the language confirmation be dismissed early', () => {
		vi.useFakeTimers();
		const { onDismissLanguageNotice } = renderIsland({ languageNotice: 'de' });

		fireEvent.click(screen.getByRole('button', { name: 'Dismiss "Interface language changed"' }));

		act(() => vi.advanceTimersByTime(220));

		expect(onDismissLanguageNotice).toHaveBeenCalledTimes(1);
	});

	it('keeps the language confirmation expanded instead of collapsing it', () => {
		vi.useFakeTimers();
		renderIsland({ languageNotice: 'de' });

		// Well inside the notice's own lifetime: the shared collapse timer that
		// shrinks the island to a dot must not apply to a completion report.
		act(() => vi.advanceTimersByTime(2000));

		expect(document.querySelector('.gl-progress-island')).toHaveAttribute('data-state', 'active');
	});

	it('hides the language confirmation even while an error is leaving', () => {
		vi.useFakeTimers();
		const { onDismissLanguageNotice, renderAgain } = renderIsland({
			languageNotice: 'de',
			textError: 'This language pair is not available.',
		});

		fireEvent.click(screen.getByRole('button', { name: 'Dismiss "Translation failed"' }));

		act(() => vi.advanceTimersByTime(2199));

		// The error is still playing its leaving transition when the notice's own
		// timer fires; the shared dismiss slot must not swallow the notice.
		expect(onDismissLanguageNotice).not.toHaveBeenCalled();

		act(() => vi.advanceTimersByTime(1));

		expect(
			screen.getByText('Interface language changed').closest('.gl-progress-island__item'),
		).toHaveClass('gl-progress-island__item--leaving');

		act(() => vi.advanceTimersByTime(220));

		expect(onDismissLanguageNotice).toHaveBeenCalledTimes(1);

		renderAgain({ languageNotice: null });

		expect(screen.queryByText('Interface language changed')).toBeNull();
	});

	it('keeps a replacement notice when the previous one was still fading out', () => {
		vi.useFakeTimers();
		const { onDismissLanguageNotice, renderAgain } = renderIsland({ languageNotice: 'de' });

		act(() => vi.advanceTimersByTime(2200));

		// The German confirmation is already fading when a newer one replaces it;
		// the pending timer belongs to the old locale and must not clear the new one.
		renderAgain({ languageNotice: 'fr' });

		act(() => vi.advanceTimersByTime(220));

		expect(onDismissLanguageNotice).not.toHaveBeenCalled();
		expect(screen.getByText('Français')).toBeInTheDocument();

		act(() => vi.advanceTimersByTime(2200 + 220));

		expect(onDismissLanguageNotice).toHaveBeenCalledTimes(1);
	});
});
