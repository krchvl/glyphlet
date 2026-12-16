// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { SiteIdentity } from './SiteIdentity';

beforeEach(() => fakeBrowser.reset());
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('site identity', () => {
	it('shows the tab favicon beside its domain and falls back when the image fails', async () => {
		vi.spyOn(browser.tabs, 'get').mockImplementation(
			async () =>
				({
					id: 7,
					url: 'https://example.com/page',
					favIconUrl: 'https://example.com/icon.png',
				}) as Browser.tabs.Tab,
		);
		const { container } = render(<SiteIdentity tabId={7} origin="https://example.com" />);

		await waitFor(() =>
			expect(container.querySelector('img')).toHaveAttribute('src', 'https://example.com/icon.png'),
		);
		expect(container).toHaveTextContent('example.com');
		expect(container.querySelector('img')).toHaveAttribute('referrerpolicy', 'no-referrer');
		fireEvent.error(container.querySelector('img')!);
		expect(container.querySelector('img')).toBeNull();
		expect(container.querySelector('svg')).toBeInTheDocument();
	});

	it.each([
		['https://other.com', 'https://example.com/icon.png'],
		['https://example.com', 'javascript:alert(1)'],
		['https://example.com', undefined],
	])('falls back for a mismatched page or invalid icon (%s, %s)', async (url, favIconUrl) => {
		const get = vi
			.spyOn(browser.tabs, 'get')
			.mockImplementation(async () => ({ id: 7, url, favIconUrl }) as Browser.tabs.Tab);
		const { container } = render(<SiteIdentity tabId={7} origin="https://example.com" />);

		await waitFor(() => expect(get).toHaveBeenCalledWith(7));
		expect(container.querySelector('img')).toBeNull();
		expect(container.querySelector('svg')).toBeInTheDocument();
	});
});
