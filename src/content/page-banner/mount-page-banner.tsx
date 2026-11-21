import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

import { createBannerStore } from './banner-store';
import type { BannerStore } from './banner-store';
import { createBannerThemeController } from './banner-theme';
import { createShadowStyles } from './shadow-styles';

const HOST_TAG = 'glyphlet-page-banner';
const CONTROLLER_KEY = '__glyphletBannerController' as const;

export type PageBannerRender = (store: BannerStore, overlayTarget: HTMLElement) => ReactNode;

export type PageBannerMountOptions = {
	initialVisible?: boolean;
	render: PageBannerRender;
};

export type PageBannerMount = {
	show: () => void;
	hide: () => void;
	dispose: () => void;
	// The mount may be replaced internally when the host element was removed
	// by the page: callers re-resolve the live controller on every access.
	isConnected: () => boolean;
	// Invokes the listener once when the banner becomes fully hidden after the
	// exit animation, or immediately when it already is.
	whenHidden: (listener: () => void) => () => void;
	// The closed shadow root is unreachable from page JavaScript; exposing it
	// here keeps it inside the content-script world for tests and teardown.
	readonly shadowRoot: ShadowRoot;
};

type BannerController = {
	host: HTMLElement;
	shadowRoot: ShadowRoot;
	root: Root;
	store: BannerStore;
	render: PageBannerRender;
	show: () => void;
	dispose: () => void;
};

type GuardedWindow = Window & {
	[CONTROLLER_KEY]?: BannerController;
};

export function mountPageBanner(options: PageBannerMountOptions): PageBannerMount {
	const guarded = window as GuardedWindow;
	const current = guarded[CONTROLLER_KEY];

	if (current) {
		if (current.host.isConnected) {
			current.show();
			return createMountHandle(current);
		}

		current.dispose();
	}

	for (const staleHost of document.querySelectorAll(HOST_TAG)) {
		staleHost.remove();
	}

	const host = document.createElement(HOST_TAG);
	host.setAttribute('data-glyphlet-ignore', '');

	// Page JavaScript must not reach the banner controls: a closed shadow root
	// keeps the shadow tree unreachable and stops event delivery into it,
	// because dispatched events never descend from the host into the shadow.
	const shadow = host.attachShadow({ mode: 'closed' });

	applyShadowStyles(shadow);

	const wrapper = document.createElement('div');
	wrapper.className = 'gl-page-banner-shadow-root';
	wrapper.lang = 'en';
	wrapper.dir = 'ltr';

	const themeController = createBannerThemeController({ wrapper });

	const bannerRoot = document.createElement('div');
	const overlayTarget = document.createElement('div');
	overlayTarget.className = 'gl-page-banner__overlay-target';

	wrapper.append(bannerRoot, overlayTarget);
	shadow.append(wrapper);
	document.documentElement.append(host);

	const store = createBannerStore(options.initialVisible ?? true);
	const root = createRoot(bannerRoot);

	bannerRoot.addEventListener('animationend', (event) => {
		const target = event.target as Element | null;

		if ((event as AnimationEvent).animationName !== 'gl-page-banner-exit') {
			return;
		}

		if (!target?.classList.contains('gl-page-banner--exiting')) {
			return;
		}

		store.finishHide();
	});

	root.render(options.render(store, overlayTarget));

	const controller: BannerController = {
		host,
		shadowRoot: shadow,
		root,
		store,
		render: options.render,
		show: () => {
			if (!host.isConnected) {
				controller.dispose();
				mountPageBanner({ initialVisible: true, render: controller.render });
				return;
			}

			store.show();
		},
		dispose: () => {
			themeController.dispose();
			store.dispose();
			root.unmount();
			host.remove();

			if (guarded[CONTROLLER_KEY] === controller) {
				delete guarded[CONTROLLER_KEY];
			}
		},
	};

	guarded[CONTROLLER_KEY] = controller;

	return createMountHandle(controller);
}

function createMountHandle(controller: BannerController): PageBannerMount {
	const current = (): BannerController => (window as GuardedWindow)[CONTROLLER_KEY] ?? controller;

	return {
		show: () => current().show(),
		hide: () => current().store.hide(),
		dispose: () => current().dispose(),
		isConnected: () => current().host.isConnected,
		whenHidden: (listener) => {
			const store = current().store;
			let done = false;
			let unsubscribe = () => {};

			const check = () => {
				if (done || store.getSnapshot() !== 'hidden') {
					return;
				}

				done = true;
				unsubscribe();
				listener();
			};

			unsubscribe = store.subscribe(check);
			check();

			return () => {
				done = true;
				unsubscribe();
			};
		},
		get shadowRoot() {
			return current().shadowRoot;
		},
	};
}

export function disposePageBanner(): void {
	const guarded = window as GuardedWindow;
	guarded[CONTROLLER_KEY]?.dispose();

	for (const host of document.querySelectorAll(HOST_TAG)) {
		host.remove();
	}
}

function applyShadowStyles(shadow: ShadowRoot): void {
	const css = createShadowStyles();

	try {
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(css);
		shadow.adoptedStyleSheets = [sheet];
	} catch {
		const style = document.createElement('style');
		style.textContent = css;
		shadow.append(style);
	}
}
