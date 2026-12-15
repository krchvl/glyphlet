// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { BannerPill, PageBanner } from './PageBanner';
import type { PageBannerProps } from './PageBanner';

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
});

afterEach(() => {
	cleanup();
});

const PAGE_LANGUAGES = [
	{ value: 'en', label: 'English' },
	{ value: 'pt-BR', label: 'Brazilian Portuguese' },
	{ value: 'ru', label: 'Russian' },
	{ value: 'es', label: 'Spanish' },
	{ value: 'de', label: 'German' },
];

const USER_LANGUAGES = [
	{ value: 'ru', label: 'Russian' },
	{ value: 'de', label: 'German' },
	{ value: 'zh-Hant-HK', label: 'Simplified Chinese (Hong Kong)' },
	{ value: 'es', label: 'Spanish' },
];

function createProps(overrides: Partial<PageBannerProps> = {}): PageBannerProps {
	return {
		detectedLanguage: 'en',
		userLanguage: 'ru',
		detectedLanguageOptions: PAGE_LANGUAGES,
		userLanguageOptions: USER_LANGUAGES,
		recentDetectedLanguages: ['en', 'es', 'pt-BR', 'de'],
		recentUserLanguages: ['ru', 'de', 'zh-Hant-HK', 'es'],
		onDetectedLanguageChange: vi.fn(),
		onUserLanguageChange: vi.fn(),
		onTranslate: vi.fn(),
		onClose: vi.fn(),
		onNeverTranslateLanguage: vi.fn(),
		onDontShowForSite: vi.fn(),
		...overrides,
	};
}

describe('PageBanner', () => {
	it('renders the page language heading and the user-language description', () => {
		render(<PageBanner {...createProps()} />);

		expect(screen.getByText(/looks like this page is in/i)).toHaveTextContent(
			'Looks like this page is in English',
		);
		expect(screen.getByText(/translate it to/i)).toHaveTextContent('Translate it to Russian');
		expect(screen.getByRole('button', { name: 'Page language: English' })).toHaveClass(
			'gl-page-banner__language-trigger',
		);
		expect(screen.getByRole('button', { name: 'Translation language: Russian' })).toHaveClass(
			'gl-page-banner__language-trigger',
		);
	});

	it('opens the page language quick list and reports a selection', async () => {
		const user = userEvent.setup();
		const props = createProps();

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'Page language: English' }));

		expect(screen.getByRole('menu')).toBeInTheDocument();
		expect(screen.getByRole('menuitem', { name: 'English' })).toBeInTheDocument();
		expect(screen.getByRole('menuitem', { name: 'More languages…' })).toBeInTheDocument();

		await user.click(screen.getByRole('menuitem', { name: 'Spanish' }));

		expect(props.onDetectedLanguageChange).toHaveBeenCalledWith('es');
	});

	it('puts the current user language first in the quick list', async () => {
		const user = userEvent.setup();
		const props = createProps();

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'Translation language: Russian' }));

		const menuItems = screen.getAllByRole('menuitem');

		expect(menuItems[0]).toHaveTextContent('Russian');

		await user.click(screen.getByRole('menuitem', { name: 'German' }));

		expect(props.onUserLanguageChange).toHaveBeenCalledWith('de');
	});

	it('opens the full language search and reports a selection', async () => {
		const user = userEvent.setup();
		const props = createProps();

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'Page language: English' }));
		await user.click(screen.getByRole('menuitem', { name: 'More languages…' }));

		expect(screen.getByPlaceholderText('Search languages')).toBeInTheDocument();
		expect(screen.getByRole('option', { name: 'Russian' })).toHaveAttribute(
			'aria-disabled',
			'true',
		);

		await user.click(screen.getByRole('option', { name: 'German' }));

		expect(props.onDetectedLanguageChange).toHaveBeenCalledWith('de');
	});

	it('requests pair statuses when the full picker opens and shows the pair card', async () => {
		const user = userEvent.setup();
		const onLanguagePickerOpen = vi.fn();
		const props = createProps({
			onLanguagePickerOpen,
			pairStatuses: {
				'en>ru': {
					sourceLanguage: 'en',
					targetLanguage: 'ru',
					ready: false,
					status: 'not_installed',
					downloadBytes: 1024,
				},
			},
		});

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'Page language: English' }));
		await user.click(screen.getByRole('menuitem', { name: 'More languages…' }));

		expect(onLanguagePickerOpen).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId('language-info')).toHaveTextContent('Available');
		expect(screen.getByTestId('language-info')).toHaveTextContent('1 KB to download');
	});

	it('forwards translate and close actions', async () => {
		const user = userEvent.setup();
		const props = createProps();

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'Translate page' }));
		await user.click(screen.getByRole('button', { name: 'Close' }));

		expect(props.onTranslate).toHaveBeenCalledTimes(1);
		expect(props.onClose).toHaveBeenCalledTimes(1);
		expect(screen.getByRole('button', { name: 'Close' })).toHaveClass('gl-button--secondary');
	});

	it('opens the close menu and reports language suppression', async () => {
		const user = userEvent.setup();
		const props = createProps();

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'More options' }));

		expect(screen.getByRole('menu')).toBeInTheDocument();
		expect(screen.getByText("Don't show for site")).toBeInTheDocument();
		expect(screen.getByRole('menuitem', { name: 'Never translate English' })).toHaveClass(
			'gl-page-banner__menu-item--danger',
		);

		await user.click(screen.getByRole('menuitem', { name: 'Never translate English' }));

		expect(props.onNeverTranslateLanguage).toHaveBeenCalledTimes(1);
	});

	it('reports the selected site snooze duration', async () => {
		const user = userEvent.setup();
		const props = createProps();

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'More options' }));
		await user.click(screen.getByRole('menuitem', { name: 'For 1 hour' }));

		expect(props.onDontShowForSite).toHaveBeenLastCalledWith('1h');

		await user.click(screen.getByRole('button', { name: 'More options' }));
		await user.click(screen.getByRole('menuitem', { name: 'For 1 day' }));

		expect(props.onDontShowForSite).toHaveBeenLastCalledWith('1d');

		await user.click(screen.getByRole('button', { name: 'More options' }));
		await user.click(screen.getByRole('menuitem', { name: 'For 7 days' }));

		expect(props.onDontShowForSite).toHaveBeenLastCalledWith('7d');

		await user.click(screen.getByRole('button', { name: 'More options' }));
		const forever = screen.getByRole('menuitem', { name: 'Forever' });

		expect(forever).toHaveClass('gl-page-banner__menu-item--danger');

		await user.click(forever);

		expect(props.onDontShowForSite).toHaveBeenLastCalledWith('forever');
	});

	it('accepts custom action labels, region label, and className', () => {
		const props = createProps({
			translateLabel: 'Translate',
			closeLabel: 'Dismiss',
			regionLabel: 'Translate this page',
			className: 'custom-banner',
		});

		const { container } = render(<PageBanner {...props} />);

		expect(container.firstElementChild).toHaveClass('gl-page-banner', 'custom-banner');
		expect(screen.getByRole('region', { name: 'Translate this page' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Translate' })).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
	});

	it('renders every control as a plain button', () => {
		render(<PageBanner {...createProps()} />);

		for (const button of screen.getAllByRole('button')) {
			expect(button).toHaveAttribute('type', 'button');
		}
	});

	it('keeps long page and user language labels in the message', () => {
		const props = createProps({
			detectedLanguage: 'pt-BR',
			userLanguage: 'zh-Hant-HK',
		});

		render(<PageBanner {...props} />);

		expect(screen.getByText(/looks like this page is in/i)).toHaveTextContent(
			'Looks like this page is in Brazilian Portuguese',
		);
		expect(screen.getByText(/translate it to/i)).toHaveTextContent(
			'Translate it to Simplified Chinese (Hong Kong)',
		);
		expect(
			screen.getByRole('button', { name: 'Page language: Brazilian Portuguese' }),
		).toBeInTheDocument();
		expect(
			screen.getByRole('button', {
				name: 'Translation language: Simplified Chinese (Hong Kong)',
			}),
		).toBeInTheDocument();
	});

	it('hides decorative icons from assistive technology', () => {
		const { container } = render(<PageBanner {...createProps()} />);
		const brand = container.querySelector('.gl-page-banner__brand img');
		const icons = container.querySelectorAll('svg');

		expect(brand).toHaveAttribute('alt', '');
		expect(brand).toHaveAttribute('aria-hidden', 'true');
		expect(icons.length).toBeGreaterThan(0);

		for (const icon of icons) {
			expect(icon).toHaveAttribute('aria-hidden', 'true');
		}

		expect(screen.queryByRole('img')).not.toBeInTheDocument();
	});

	it('shows a busy translation state with a cancel action', async () => {
		const user = userEvent.setup();
		const props = createProps({ phase: 'translating', onCancel: vi.fn() });

		render(<PageBanner {...props} />);

		expect(screen.getByRole('button', { name: 'Translating…' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Page language: English' })).toBeDisabled();
		expect(screen.getByRole('button', { name: 'Translation language: Russian' })).toBeDisabled();

		await user.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(props.onCancel).toHaveBeenCalledTimes(1);
	});

	it('shows the downloading state without a cancel action', () => {
		render(<PageBanner {...createProps({ phase: 'downloading', onCancel: vi.fn() })} />);

		expect(screen.getByRole('button', { name: 'Downloading…' })).toBeDisabled();
		expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
		expect(screen.getByText('Downloading the translation model…')).toBeInTheDocument();
	});

	it('restores the original page from the translated state', async () => {
		const user = userEvent.setup();
		const props = createProps({ phase: 'translated', onRestore: vi.fn() });

		render(<PageBanner {...props} />);

		await user.click(screen.getByRole('button', { name: 'Restore original' }));

		expect(props.onRestore).toHaveBeenCalledTimes(1);
		expect(screen.getByText('Page translated.')).toBeInTheDocument();
	});

	it('retries after a failure', async () => {
		const user = userEvent.setup();
		const props = createProps({
			phase: 'error',
			statusMessage: 'This page can’t be translated.',
			statusTone: 'error',
			onRetry: vi.fn(),
		});

		render(<PageBanner {...props} />);

		expect(screen.getByRole('status')).toHaveTextContent('This page can’t be translated.');

		await user.click(screen.getByRole('button', { name: 'Try again' }));

		expect(props.onRetry).toHaveBeenCalledTimes(1);
	});

	it('disables translation when the pair is unavailable', () => {
		render(
			<PageBanner
				{...createProps({
					pairSupported: false,
					statusMessage: 'This language pair is not available.',
					statusTone: 'warning',
				})}
			/>,
		);

		expect(screen.getByRole('button', { name: 'Translate page' })).toBeDisabled();
		expect(screen.getByRole('status')).toHaveTextContent('This language pair is not available.');
	});

	it('hides the phase status UI when the notification pill carries it', () => {
		render(<PageBanner {...createProps({ phase: 'downloading', hideStatus: true })} />);

		expect(screen.queryByText('Downloading the translation model…')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Downloading…' })).toBeNull();
		expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
	});
});

describe('BannerPill', () => {
	it('renders info and success confirmations', () => {
		const { rerender } = render(<BannerPill message="Never translate Russian." kind="info" />);

		expect(screen.getByRole('status')).toHaveTextContent('Never translate Russian.');
		expect(screen.queryByRole('button')).toBeNull();

		rerender(<BannerPill message="Original page restored." kind="success" closing />);

		expect(screen.getByRole('status')).toHaveTextContent('Original page restored.');
		expect(screen.getByRole('status')).toHaveClass('gl-page-banner-pill--closing');
	});

	it('renders the progress kind with a spinner and no controls', () => {
		render(<BannerPill message="Translating…" kind="progress" />);

		expect(screen.getByRole('status')).toHaveTextContent('Translating…');
		expect(screen.getByRole('status')).toHaveClass('gl-page-banner-pill--progress');
		expect(screen.queryByRole('button')).toBeNull();
	});

	it('renders a bottom-centred border fill for translation progress', () => {
		const { container } = render(
			<BannerPill message="Translating…" kind="progress" progress={50} />,
		);
		const border = container.querySelector('.gl-page-banner-pill__border-progress');

		expect(border).not.toBeNull();
		expect((border as HTMLElement).style.getPropertyValue('--gl-pill-progress-x')).toBe('35.5%');
		expect((border as HTMLElement).style.getPropertyValue('--gl-pill-progress-y')).toBe('71%');
	});

	it('interpolates the border fill between progress values', () => {
		const frames: FrameRequestCallback[] = [];
		const originalRequest = window.requestAnimationFrame;
		const originalCancel = window.cancelAnimationFrame;
		const nowSpy = vi.spyOn(performance, 'now').mockReturnValue(0);

		window.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
			frames.push(callback);

			return frames.length;
		});
		window.cancelAnimationFrame = vi.fn();

		try {
			const { container, rerender } = render(
				<BannerPill message="Translating…" kind="progress" progress={0} />,
			);

			rerender(<BannerPill message="Translating…" kind="progress" progress={100} />);

			const border = container.querySelector(
				'.gl-page-banner-pill__border-progress',
			) as HTMLElement;

			nowSpy.mockReturnValue(325);
			frames.shift()?.(325);

			expect(parseFloat(border.style.getPropertyValue('--gl-pill-progress-y'))).toBeCloseTo(124.25);

			nowSpy.mockReturnValue(650);
			frames.shift()?.(650);

			expect(border.style.getPropertyValue('--gl-pill-progress-y')).toBe('142%');
		} finally {
			window.requestAnimationFrame = originalRequest;
			window.cancelAnimationFrame = originalCancel;
			nowSpy.mockRestore();
		}
	});
});
