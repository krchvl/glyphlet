// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { LanguageOption } from '@/shared/languages';

import { BannerRuntime } from './banner-runtime';
import { createBannerViewStore } from './banner-view-store';
import { disposePageBanner, mountPageBanner } from './mount-page-banner';
import type { PageBannerRender } from './mount-page-banner';

const SOURCE_OPTIONS: LanguageOption[] = [
	{ value: 'en', label: 'English' },
	{ value: 'ru', label: 'Russian' },
	{ value: 'es', label: 'Spanish' },
];

const TARGET_OPTIONS: LanguageOption[] = [
	{ value: 'ru', label: 'Russian' },
	{ value: 'en', label: 'English' },
];

function createRender(): PageBannerRender {
	function renderBanner(
		visibility: Parameters<PageBannerRender>[0],
		overlayTarget: Parameters<PageBannerRender>[1],
	) {
		const view = createBannerViewStore({
			phase: 'ready',
			statusMessage: null,
			statusTone: 'normal',
			statusHidden: false,
			pill: null,
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			sourceOptions: SOURCE_OPTIONS,
			targetOptions: TARGET_OPTIONS,
			pairStatuses: {},
			pairSupported: true,
		});

		return (
			<BannerRuntime
				visibility={visibility}
				view={view}
				overlayTarget={overlayTarget}
				actions={{
					onDetectedLanguageChange: vi.fn(),
					onUserLanguageChange: vi.fn(),
					onTranslate: vi.fn(),
					onCancel: vi.fn(),
					onRestore: vi.fn(),
					onRetry: vi.fn(),
					onClose: () => visibility.hide(),
					onNeverTranslateLanguage: vi.fn(),
					onDontShowForSite: vi.fn(),
					onLanguagePickerOpen: vi.fn(),
				}}
			/>
		);
	}

	return renderBanner;
}

beforeAll(() => {
	Element.prototype.scrollIntoView = vi.fn();
	Element.prototype.scrollTo = vi.fn();
	Element.prototype.getAnimations ??= () => [];

	class ResizeObserverStub {
		observe() {}

		unobserve() {}

		disconnect() {}
	}

	window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
});

afterEach(() => {
	disposePageBanner();
	cleanup();
	document.body.innerHTML = '';
	document.documentElement.style.overflow = '';
});

function getHost(): HTMLElement {
	const host = document.querySelector('glyphlet-page-banner');

	if (!(host instanceof HTMLElement)) {
		throw new Error('The banner host was not mounted.');
	}

	return host;
}

// The shadow root is closed: page JavaScript sees `host.shadowRoot === null`,
// and the tests reach it through the content-script-world controller handle.
function getShadowRoot(): ShadowRoot {
	const controller = (
		window as unknown as { __glyphletBannerController?: { shadowRoot?: ShadowRoot } }
	).__glyphletBannerController;

	if (!controller?.shadowRoot) {
		throw new Error('The banner shadow root was not created.');
	}

	return controller.shadowRoot;
}

function getView() {
	return within(getShadowRoot() as unknown as HTMLElement);
}

function shadowCss(shadow: ShadowRoot): string {
	const adopted =
		shadow.adoptedStyleSheets
			?.map((sheet) =>
				Array.from(sheet.cssRules)
					.map((rule) => rule.cssText)
					.join('\n'),
			)
			.join('\n') ?? '';

	return `${adopted}\n${shadow.querySelector('style')?.textContent ?? ''}`;
}

describe('mountPageBanner', () => {
	it('mounts an ignored, styled shadow host outside the body', async () => {
		mountPageBanner({ render: createRender() });

		const host = getHost();
		const view = getView();
		const shadow = getShadowRoot();

		expect(host.getAttribute('data-glyphlet-ignore')).toBe('');
		expect(host.parentElement).toBe(document.documentElement);
		// Closed shadow root: page JavaScript cannot reach the banner controls.
		expect(host.shadowRoot).toBeNull();
		expect(shadowCss(shadow)).toContain(':host');
		expect(shadowCss(shadow)).toContain('display: contents');
		expect(
			(shadow.adoptedStyleSheets?.length ?? 0) + shadow.querySelectorAll('style').length,
		).toBeGreaterThan(0);
		expect(document.head.querySelector('style')).toBeNull();

		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		});
	});

	it('applies the resolved theme to the shadow wrapper', () => {
		mountPageBanner({ render: createRender() });

		const wrapper = getShadowRoot().querySelector('.gl-page-banner-shadow-root');

		expect(wrapper).toHaveAttribute('data-theme', 'light');
	});

	it('renders menus inside the shadow root', async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });

		mountPageBanner({ render: createRender() });

		const view = getView();
		const overlayTarget = getShadowRoot().querySelector('.gl-page-banner__overlay-target');

		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Page language: English' })).toBeInTheDocument();
		});
		await user.click(view.getByRole('button', { name: 'Page language: English' }));

		expect(overlayTarget?.querySelector('[role="menu"]')).not.toBeNull();
		expect(document.querySelector('#headlessui-portal-root')).toBeNull();
		expect(document.body.querySelector('[role="menu"]')).toBeNull();
	});

	it('opens the full picker inside the shadow root', async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });
		document.documentElement.style.overflow = 'scroll';

		mountPageBanner({ render: createRender() });

		const view = getView();
		const shadow = getShadowRoot();
		const overlayTarget = shadow.querySelector('.gl-page-banner__overlay-target');

		await waitFor(() => {
			expect(shadow.querySelector('.gl-page-banner')).not.toBeNull();
		});

		const trigger = view.getByRole('button', { name: 'Page language: English' });

		await user.click(trigger);
		await user.click(view.getByRole('menuitem', { name: 'More languages…' }));

		await waitFor(() => {
			expect(overlayTarget?.querySelector('.gl-language-picker-overlay__panel')).not.toBeNull();
		});

		const panel = overlayTarget?.querySelector('.gl-language-picker-overlay__panel') as HTMLElement;
		const titleId = panel.getAttribute('aria-labelledby');
		const searchInput = overlayTarget?.querySelector('input[placeholder="Search languages"]');

		expect(document.querySelector('.gl-language-picker-overlay__panel')).toBeNull();
		expect(panel).toHaveAttribute('role', 'dialog');
		expect(panel).toHaveAttribute('aria-modal', 'true');
		expect(titleId).not.toBeNull();
		expect(panel.querySelector(`[id="${titleId}"]`)).toHaveTextContent('Choose a language');
		expect(document.documentElement.style.overflow).toBe('hidden');
		expect(searchInput).not.toBeNull();

		await waitFor(() => {
			expect(shadow.activeElement).toBe(searchInput);
		});

		await user.keyboard('{Escape}');

		await waitFor(() => {
			expect(overlayTarget?.querySelector('.gl-language-picker-overlay__panel')).toBeNull();
		});

		expect(document.documentElement.style.overflow).toBe('scroll');
		expect(shadow.activeElement).toBe(trigger);
	});

	it('reuses the existing host on repeated mounts', () => {
		mountPageBanner({ render: createRender() });

		const firstHost = getHost();

		mountPageBanner({ render: createRender() });

		expect(document.querySelectorAll('glyphlet-page-banner')).toHaveLength(1);
		expect(getHost()).toBe(firstHost);
	});

	it('restores the banner after the page removes the host', async () => {
		const mount = mountPageBanner({ render: createRender() });
		const firstHost = getHost();

		firstHost.remove();
		mount.show();

		const secondHost = getHost();
		const view = getView();

		expect(secondHost).not.toBe(firstHost);
		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		});
	});

	it('animates the close path and unmounts after the exit', async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });

		mountPageBanner({ render: createRender() });

		const view = getView();

		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Close' })).toBeInTheDocument();
		});

		await user.click(view.getByRole('button', { name: 'Close' }));

		expect(getShadowRoot().querySelector('.gl-page-banner')).toHaveClass('gl-page-banner--exiting');

		await waitFor(() => {
			expect(view.queryByRole('button', { name: 'Translate page' })).toBeNull();
		});
	});
});
