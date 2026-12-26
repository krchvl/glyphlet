// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExclusionsSection } from './ExclusionsSection';

describe('ExclusionsSection', () => {
	afterEach(() => cleanup());

	it('lists every site with the count of its effective elements', async () => {
		const loadSites = vi.fn(async () => ({
			sites: [
				{ origin: 'https://nousai.site', enabled: 2, total: 2 },
				{ origin: 'https://example.com', enabled: 1, total: 3 },
			],
		}));

		render(<ExclusionsSection loadSites={loadSites} onSelect={vi.fn()} />);

		expect(await screen.findByText('nousai.site')).toBeInTheDocument();
		expect(screen.getByText('2 elements')).toBeInTheDocument();
		expect(screen.getByText('example.com')).toBeInTheDocument();
		// A switched-off rule is counted in the total but not as effective.
		expect(screen.getByText('1 element of 3')).toBeInTheDocument();
	});

	it('opens a site from its row', async () => {
		const onSelect = vi.fn();
		const loadSites = vi.fn(async () => ({
			sites: [{ origin: 'https://nousai.site', enabled: 1, total: 1 }],
		}));

		render(<ExclusionsSection loadSites={loadSites} onSelect={onSelect} />);

		await userEvent.click(await screen.findByRole('button', { name: /nousai\.site/ }));

		expect(onSelect).toHaveBeenCalledExactlyOnceWith('https://nousai.site');
	});

	it('explains the empty state', async () => {
		render(<ExclusionsSection loadSites={vi.fn(async () => ({ sites: [] }))} onSelect={vi.fn()} />);

		expect(await screen.findByText(/No site has excluded elements yet/)).toBeInTheDocument();
	});

	it('reports a failed load instead of an empty list', async () => {
		render(
			<ExclusionsSection
				loadSites={vi.fn(async () => {
					throw new Error('gone');
				})}
				onSelect={vi.fn()}
			/>,
		);

		expect(
			await screen.findByText('Couldn’t load the excluded elements. Try again.'),
		).toBeInTheDocument();
	});

	it('reloads when the refresh token changes', async () => {
		const loadSites = vi.fn(async () => ({ sites: [] }));
		const view = render(
			<ExclusionsSection refreshToken={0} loadSites={loadSites} onSelect={vi.fn()} />,
		);

		expect(await screen.findByText(/No site has excluded elements yet/)).toBeInTheDocument();
		expect(loadSites).toHaveBeenCalledTimes(1);

		view.rerender(<ExclusionsSection refreshToken={1} loadSites={loadSites} onSelect={vi.fn()} />);

		await screen.findByText(/No site has excluded elements yet/);
		expect(loadSites).toHaveBeenCalledTimes(2);
	});
});
