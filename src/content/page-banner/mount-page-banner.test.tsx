// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createBannerStore } from './banner-store';
import { disposePageBanner, mountPageBanner } from './mount-page-banner';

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
	vi.useRealTimers();
});

function getHost(): HTMLElement {
	const host = document.querySelector('glyphlet-page-banner');

	if (!(host instanceof HTMLElement)) {
		throw new Error('The banner host was not mounted.');
	}

	return host;
}

function getView(host: HTMLElement) {
	if (!host.shadowRoot) {
		throw new Error('The banner shadow root was not created.');
	}

	return within(host.shadowRoot as unknown as HTMLElement);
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

describe('banner store exit transition', () => {
	it('moves to exiting and completes when the exit animation ends', () => {
		const store = createBannerStore(true, { prefersReducedMotion: () => false });

		store.hide();
		expect(store.getSnapshot()).toBe('exiting');

		store.finishHide();
		expect(store.getSnapshot()).toBe('hidden');
	});

	it('completes through the fallback timer when no animation event arrives', () => {
		vi.useFakeTimers();

		const store = createBannerStore(true, {
			exitDurationMs: 400,
			prefersReducedMotion: () => false,
		});

		store.hide();

		vi.advanceTimersByTime(499);
		expect(store.getSnapshot()).toBe('exiting');

		vi.advanceTimersByTime(1);
		expect(store.getSnapshot()).toBe('hidden');
	});

	it('cancels a pending exit when the banner is shown again', () => {
		vi.useFakeTimers();

		const store = createBannerStore(true, { prefersReducedMotion: () => false });

		store.hide();
		store.show();
		vi.advanceTimersByTime(500);

		expect(store.getSnapshot()).toBe('visible');
	});

	it('skips the exit animation when reduced motion is preferred', () => {
		const store = createBannerStore(true, { prefersReducedMotion: () => true });

		store.hide();

		expect(store.getSnapshot()).toBe('hidden');
	});
});

describe('mountPageBanner', () => {
	it('mounts an ignored, styled shadow host outside the body', async () => {
		mountPageBanner();

		const host = getHost();
		const view = getView(host);

		expect(host.getAttribute('data-glyphlet-ignore')).toBe('');
		expect(host.parentElement).toBe(document.documentElement);
		expect(host.shadowRoot).not.toBeNull();
		expect(shadowCss(host.shadowRoot!)).toContain(':host');
		expect(shadowCss(host.shadowRoot!)).toContain('display: contents');
		expect(
			(host.shadowRoot!.adoptedStyleSheets?.length ?? 0) +
				host.shadowRoot!.querySelectorAll('style').length,
		).toBeGreaterThan(0);
		expect(document.head.querySelector('style')).toBeNull();

		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		});
	});

	it('renders menus inside the shadow root', async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });

		mountPageBanner();

		const host = getHost();
		const view = getView(host);
		const overlayTarget = host.shadowRoot!.querySelector('.gl-page-banner__overlay-target');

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

		mountPageBanner();

		const host = getHost();
		const view = getView(host);
		const overlayTarget = host.shadowRoot!.querySelector('.gl-page-banner__overlay-target');

		await waitFor(() => {
			expect(host.shadowRoot!.querySelector('.gl-page-banner')).not.toBeNull();
		});

		const trigger = view.getByRole('button', { name: 'Page language: English' });

		await user.click(trigger);
		await user.click(view.getByRole('menuitem', { name: 'More languages…' }));

		await waitFor(() => {
			expect(overlayTarget?.querySelector('.gl-page-banner__picker-panel')).not.toBeNull();
		});

		const panel = overlayTarget?.querySelector('.gl-page-banner__picker-panel') as HTMLElement;
		const titleId = panel.getAttribute('aria-labelledby');
		const searchInput = overlayTarget?.querySelector('input[placeholder="Search languages"]');

		expect(document.querySelector('.gl-page-banner__picker-panel')).toBeNull();
		expect(panel).toHaveAttribute('role', 'dialog');
		expect(panel).toHaveAttribute('aria-modal', 'true');
		expect(titleId).not.toBeNull();
		expect(panel.querySelector(`[id="${titleId}"]`)).toHaveTextContent('Choose a language');
		expect(document.documentElement.style.overflow).toBe('hidden');
		expect(searchInput).not.toBeNull();

		await waitFor(() => {
			expect(host.shadowRoot!.activeElement).toBe(searchInput);
		});

		await user.keyboard('{Escape}');

		await waitFor(() => {
			expect(overlayTarget?.querySelector('.gl-page-banner__picker-panel')).toBeNull();
		});

		expect(document.documentElement.style.overflow).toBe('scroll');
		expect(host.shadowRoot!.activeElement).toBe(trigger);
	});

	it('reuses the existing host on repeated mounts', async () => {
		mountPageBanner();

		const firstHost = getHost();

		mountPageBanner();

		expect(document.querySelectorAll('glyphlet-page-banner')).toHaveLength(1);
		expect(getHost()).toBe(firstHost);
	});

	it('restores the banner after the page removes the host', async () => {
		mountPageBanner();

		const firstHost = getHost();

		firstHost.remove();
		mountPageBanner();

		const secondHost = getHost();
		const view = getView(secondHost);

		expect(secondHost).not.toBe(firstHost);
		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		});
	});

	it('shows the close menu in demo mode without persisting its actions', async () => {
		const user = userEvent.setup({ pointerEventsCheck: 0 });

		mountPageBanner();

		const host = getHost();
		const view = getView(host);

		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Close' })).toBeInTheDocument();
		});

		expect(view.getByRole('button', { name: 'More options' })).toBeInTheDocument();

		await user.click(view.getByRole('button', { name: 'More options' }));

		expect(view.getByRole('menu')).toBeInTheDocument();

		await user.keyboard('{Escape}');

		await user.click(view.getByRole('button', { name: 'Close' }));

		expect(host.shadowRoot!.querySelector('.gl-page-banner')).toHaveClass(
			'gl-page-banner--exiting',
		);

		await waitFor(() => {
			expect(view.queryByRole('button', { name: 'Translate page' })).toBeNull();
		});

		mountPageBanner();

		await waitFor(() => {
			expect(view.getByRole('button', { name: 'Translate page' })).toBeInTheDocument();
		});
	});
});
