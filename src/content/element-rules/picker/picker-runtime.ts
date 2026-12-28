import { registerOwnedUiElement, unregisterOwnedUiElement } from '@/content/owned-ui';
import { IGNORE_ATTRIBUTE } from '@/content/page-translation/element-policy';
import { resolveUiLocale } from '@/shared/i18n/browser-locale';
import { SYSTEM_INTERFACE_LANGUAGE } from '@/shared/i18n/types';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';
import {
	INTERFACE_LANGUAGE_STORAGE_KEY,
	THEME_STORAGE_KEY,
	parseInterfaceLanguagePreference,
} from '@/shared/settings';

import { createElementPicker, resolvePickerTheme } from './picker-controller';
import type { ElementPicker, ElementPickerSelection } from './picker-controller';

export type ElementPickerRuntimeOptions = {
	document: Document;
	view: Window;
	// Reports the confirmed selection; the caller stores it for the document
	// origin and answers with nothing.
	onConfirm: (selection: ElementPickerSelection) => Promise<void> | void;
	onCancel?: () => void;
	readThemePreference?: () => Promise<string>;
	readInterfaceLanguagePreference?: () => Promise<InterfaceLanguagePreference>;
};

export type ElementPickerRuntime = {
	// Starts a picker session; starting again replaces the active one.
	start: () => void;
	stop: () => void;
	// True from the moment a session is requested until it is confirmed,
	// cancelled, replaced or stopped.
	isActive: () => boolean;
	// Outlines the elements a stored rule matches while the user points at it in
	// the popup. An empty selector clears the outline.
	preview: (selector: string) => void;
};

const PREVIEW_STYLE = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147483599; pointer-events: none; }
.gl-preview__box {
	position: fixed;
	pointer-events: none;
	border: 2px dashed var(--gl-accent);
	border-radius: 4px;
	background: color-mix(in srgb, var(--gl-accent) 8%, transparent);
}
:host { --gl-accent: #4d4ceb; }
:host([data-theme='dark']) { --gl-accent: #6867f4; }
`;

const PREVIEW_LIMIT = 50;

// Previews a stored exclusion rule: every element the selector matches is
// outlined while the user reviews the rule in the popup.
export type ElementRulePreview = {
	stop: () => void;
};

export function createRulePreview(options: {
	document: Document;
	view: Window;
	selector: string;
	theme: 'light' | 'dark';
}): ElementRulePreview {
	const host = options.document.createElement('glyphlet-rule-preview');
	const root = host.attachShadow({ mode: 'open' });
	const AbortControllerCtor = (
		options.view as unknown as { AbortController: typeof AbortController }
	).AbortController;
	const controller = new AbortControllerCtor();

	host.setAttribute(IGNORE_ATTRIBUTE, '');
	host.setAttribute('aria-hidden', 'true');
	host.dataset.theme = options.theme;
	registerOwnedUiElement(host);

	const style = options.document.createElement('style');
	style.textContent = PREVIEW_STYLE;
	root.append(style);

	let elements: Element[] = [];

	function draw(): void {
		for (const box of [...root.querySelectorAll('.gl-preview__box')]) {
			box.remove();
		}

		for (const element of elements.slice(0, PREVIEW_LIMIT)) {
			const rect = element.getBoundingClientRect();
			const box = options.document.createElement('div');
			box.className = 'gl-preview__box';
			box.style.left = `${Math.max(0, rect.left)}px`;
			box.style.top = `${Math.max(0, rect.top)}px`;
			box.style.width = `${Math.max(0, rect.width)}px`;
			box.style.height = `${Math.max(0, rect.height)}px`;
			root.append(box);
		}
	}

	try {
		elements = [...options.document.querySelectorAll(options.selector)];
	} catch {
		elements = [];
	}

	options.document.documentElement.append(host);
	draw();

	options.view.addEventListener('scroll', draw, {
		capture: true,
		passive: true,
		signal: controller.signal,
	});
	options.view.addEventListener('resize', draw, {
		passive: true,
		signal: controller.signal,
	});

	return {
		stop: () => {
			controller.abort();
			unregisterOwnedUiElement(host);
			host.remove();
		},
	};
}

function defaultReadThemePreference(): Promise<string> {
	return browser.storage.local.get(THEME_STORAGE_KEY).then((stored) => {
		const value = stored[THEME_STORAGE_KEY];

		return typeof value === 'string' ? value : 'system';
	});
}

function defaultReadInterfaceLanguagePreference(): Promise<InterfaceLanguagePreference> {
	return browser.storage.local
		.get(INTERFACE_LANGUAGE_STORAGE_KEY)
		.then((stored) => parseInterfaceLanguagePreference(stored[INTERFACE_LANGUAGE_STORAGE_KEY]))
		.catch(() => SYSTEM_INTERFACE_LANGUAGE);
}

export function createElementPickerRuntime(
	options: ElementPickerRuntimeOptions,
): ElementPickerRuntime {
	const readThemePreference = options.readThemePreference ?? defaultReadThemePreference;
	const readInterfaceLanguagePreference =
		options.readInterfaceLanguagePreference ?? defaultReadInterfaceLanguagePreference;

	let picker: ElementPicker | null = null;
	let preview: ElementRulePreview | null = null;
	let previewRevision = 0;
	let active = false;

	function stopPreview(): void {
		previewRevision += 1;
		preview?.stop();
		preview = null;
	}

	function stop(): void {
		active = false;
		picker?.stop();
		picker = null;
		stopPreview();
	}

	return {
		start: () => {
			stop();
			active = true;

			void Promise.all([readThemePreference(), readInterfaceLanguagePreference()])
				.then(([themePreference, languagePreference]) => {
					if (!active) {
						return;
					}

					picker = createElementPicker({
						document: options.document,
						view: options.view,
						theme: resolvePickerTheme(options.view, themePreference),
						locale: resolveUiLocale(languagePreference),
						onConfirm: (selection) => {
							active = false;
							picker = null;
							void Promise.resolve(options.onConfirm(selection)).catch(() => undefined);
						},
						onCancel: () => {
							active = false;
							picker = null;
							options.onCancel?.();
						},
					});
				})
				.catch(() => {
					active = false;
				});
		},
		stop,
		isActive: () => active,
		preview: (selector) => {
			const revision = ++previewRevision;

			preview?.stop();
			preview = null;

			if (selector.trim() === '') {
				return;
			}

			void readThemePreference()
				.then((preference) => {
					if (revision !== previewRevision) {
						return;
					}

					preview = createRulePreview({
						document: options.document,
						view: options.view,
						selector,
						theme: resolvePickerTheme(options.view, preference),
					});
				})
				.catch(() => undefined);
		},
	};
}
