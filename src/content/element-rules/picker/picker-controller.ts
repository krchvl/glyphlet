import { registerOwnedUiElement, unregisterOwnedUiElement } from '@/content/owned-ui';
import { IGNORE_ATTRIBUTE } from '@/content/page-translation/element-policy';
import { parseThemePreference, resolveThemePreference } from '@/shared/settings';

import { generateSelectorCandidates, generateSimilarSelectors } from '../selector-generator';
import type { SelectorCandidate } from '../selector-generator';

export type ElementPickerSelection = {
	selector: string;
	label: string;
	matches: number;
	element: Element;
};

export type ElementPickerOptions = {
	document: Document;
	view: Window;
	// The site's own element under the pointer is resolved through this hook so
	// the picker never reports its own UI as the picked element.
	onConfirm: (selection: ElementPickerSelection) => void;
	onCancel: () => void;
	// Called whenever the candidate selector changes, so the caller can preview
	// the current selection before the user confirms it.
	onPreview?: (selection: ElementPickerSelection | null) => void;
	// The resolved popup theme, so the panel matches the controls the user
	// opened it from.
	theme: 'light' | 'dark';
};

export type ElementPicker = {
	stop: () => void;
	isActive: () => boolean;
	root: ShadowRoot;
};

const HOST_TAG = 'glyphlet-element-picker';

const HIGHLIGHT_LIMIT = 50;

const PICKER_STYLES = `
:host {
	all: initial;
	position: fixed;
	inset: 0;
	z-index: 2147483600;
	pointer-events: none;
	font-family: var(--gl-font);
}

.gl-picker__box {
	position: fixed;
	pointer-events: none;
	border: 2px solid var(--gl-accent);
	border-radius: 4px;
	background: color-mix(in srgb, var(--gl-accent) 12%, transparent);
	transition: none;
}

.gl-picker__box--match {
	border-style: dashed;
	background: color-mix(in srgb, var(--gl-accent) 6%, transparent);
}

.gl-picker__box--primary {
	border-width: 3px;
}

.gl-picker__box--pinned {
	border-style: solid;
	border-width: 3px;
	background: color-mix(in srgb, var(--gl-accent) 20%, transparent);
}

.gl-picker__panel {
	position: fixed;
	left: 50%;
	bottom: 24px;
	transform: translateX(-50%);
	display: flex;
	flex-direction: column;
	gap: 10px;
	width: min(520px, calc(100vw - 32px));
	padding: 14px 16px;
	pointer-events: auto;
	background: var(--gl-card-bg);
	color: var(--gl-content-text);
	border: 1px solid var(--gl-card-border);
	border-radius: var(--gl-radius-card);
	box-shadow: var(--gl-shadow-popover);
	font-size: var(--gl-text-sm);
	line-height: var(--gl-leading-normal);
}

.gl-picker__title {
	font-size: var(--gl-text-md);
	font-weight: var(--gl-weight-semibold);
}

.gl-picker__selector {
	font-family: var(--gl-font-mono);
	font-size: var(--gl-text-2xs);
	color: var(--gl-content-text-secondary);
	word-break: break-all;
}

.gl-picker__meta {
	font-size: var(--gl-text-2xs);
	color: var(--gl-content-text-secondary);
}

.gl-picker__meta[data-tone='error'] {
	color: var(--gl-error);
}

.gl-picker__hint {
	font-size: var(--gl-text-2xs);
	color: var(--gl-content-text-secondary);
}

.gl-picker__row {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
}

.gl-picker__button {
	font: inherit;
	padding: 6px 12px;
	min-height: 32px;
	color: var(--gl-content-text);
	background: var(--gl-content-chip-bg);
	border: 1px solid var(--gl-content-chip-border);
	border-radius: var(--gl-radius-control);
	cursor: pointer;
}

.gl-picker__button:hover {
	background: var(--gl-content-chip-bg-hover);
}

.gl-picker__button[aria-pressed='true'] {
	background: var(--gl-content-option-bg-selected);
	border-color: var(--gl-accent);
	color: var(--gl-accent);
}

.gl-picker__button:disabled {
	opacity: 0.5;
	cursor: default;
}

.gl-picker__button--primary {
	background: var(--gl-accent);
	border-color: var(--gl-accent);
	color: #ffffff;
}

.gl-picker__button--primary:hover {
	background: color-mix(in srgb, var(--gl-accent) 88%, #000000);
}

.gl-picker__button:focus-visible {
	outline: none;
	box-shadow: var(--gl-focus-ring);
}

@media (prefers-reduced-motion: reduce) {
	.gl-picker__box {
		transition: none;
	}
}
`;

// The picker owns its own token values: the popup stylesheet is not present in
// a page, and the shadow root must not read page CSS.
const PICKER_TOKENS = `
:host {
	--gl-font: system-ui, -apple-system, 'Segoe UI', sans-serif;
	--gl-font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
	--gl-dark-bg: #111321;
	--gl-dark-surface: #191b2b;
	--gl-dark-border: #30344b;
	--gl-dark-text: #f7f8ff;
	--gl-dark-text-secondary: #a5a9c3;
	--gl-light-bg: #f4f5fb;
	--gl-light-surface: #ffffff;
	--gl-light-surface-secondary: #eef0fa;
	--gl-light-border: #e2e4f0;
	--gl-light-text: #151624;
	--gl-light-text-secondary: #707286;
	--gl-accent: #4d4ceb;
	--gl-accent-dark: #6867f4;
	--gl-accent-subtle: #ececff;
	--gl-accent-subtle-dark: #28294d;
	--gl-error: #c33f52;
	--gl-error-dark: #f07a89;
	--gl-radius-control: 10px;
	--gl-radius-card: 12px;
	--gl-text-2xs: 12px;
	--gl-text-sm: 14px;
	--gl-text-md: 15px;
	--gl-weight-medium: 500;
	--gl-weight-semibold: 600;
	--gl-leading-normal: 1.45;
	--gl-focus-ring: 0 0 0 3px rgba(77, 76, 235, 0.36);
	--gl-shadow-popover: 0 18px 40px rgba(17, 19, 33, 0.24);
	--gl-content-text: var(--gl-light-text);
	--gl-content-text-secondary: var(--gl-light-text-secondary);
	--gl-card-bg: var(--gl-light-surface);
	--gl-card-border: var(--gl-light-border);
	--gl-content-chip-bg: var(--gl-light-surface-secondary);
	--gl-content-chip-bg-hover: var(--gl-light-border);
	--gl-content-chip-border: var(--gl-light-border);
	--gl-content-option-bg-selected: var(--gl-accent-subtle);
}

:host([data-theme='dark']) {
	--gl-content-text: var(--gl-dark-text);
	--gl-content-text-secondary: var(--gl-dark-text-secondary);
	--gl-card-bg: var(--gl-dark-surface);
	--gl-card-border: var(--gl-dark-border);
	--gl-content-chip-bg: #22263a;
	--gl-content-chip-bg-hover: var(--gl-dark-border);
	--gl-content-chip-border: var(--gl-dark-border);
	--gl-content-option-bg-selected: var(--gl-accent-subtle-dark);
	--gl-error: var(--gl-error-dark);
	--gl-accent: var(--gl-accent-dark);
	--gl-focus-ring: 0 0 0 3px rgba(104, 103, 244, 0.36);
}
`;

type Level = 'element' | 'parent' | 'grandparent';

type Scope = 'single' | 'similar';

const LEVEL_STEPS: readonly Level[] = ['element', 'parent', 'grandparent'];

// Option on a Mac keyboard reports itself as `altKey`, so only the label of the
// modifier differs; the gesture is the same on every platform.
function modifierLabel(view: Window): string {
	const navigator = view.navigator as
		(Navigator & { userAgentData?: { platform?: string } }) | undefined;
	const platform = navigator?.userAgentData?.platform ?? navigator?.platform ?? '';

	return /mac/i.test(platform) ? 'Option' : 'Alt';
}

function labelFor(element: Element): string {
	const name = element.getAttribute('aria-label') ?? element.getAttribute('data-testid') ?? '';
	const tag = element.localName;

	if (name.trim() !== '') {
		return `${name.trim().slice(0, 40)} · ${tag}`;
	}

	const role = element.getAttribute('role');

	if (role !== null && role !== '') {
		return `${role} · ${tag}`;
	}

	return tag;
}

export function resolvePickerTheme(view: Window, preference: string): 'light' | 'dark' {
	const prefersDark =
		typeof view.matchMedia === 'function'
			? view.matchMedia('(prefers-color-scheme: dark)').matches
			: false;

	return resolveThemePreference(parseThemePreference(preference), prefersDark);
}

export function createElementPicker(options: ElementPickerOptions): ElementPicker {
	const { document, view } = options;
	const host = document.createElement(HOST_TAG);
	const root = host.attachShadow({ mode: 'open' });
	// The controller must come from the page's realm: an AbortSignal of another
	// realm is rejected by `addEventListener` on the page's nodes.
	const AbortControllerCtor = (view as unknown as { AbortController: typeof AbortController })
		.AbortController;
	const controller = new AbortControllerCtor();
	const { signal } = controller;

	host.setAttribute(IGNORE_ATTRIBUTE, '');
	host.setAttribute('aria-hidden', 'true');
	registerOwnedUiElement(host);
	host.dataset.theme = options.theme;

	const style = document.createElement('style');
	style.textContent = `${PICKER_TOKENS}${PICKER_STYLES}`;

	const boxes = document.createElement('div');
	const primaryBox = document.createElement('div');
	primaryBox.className = 'gl-picker__box gl-picker__box--primary';

	const panel = document.createElement('div');
	panel.className = 'gl-picker__panel';
	panel.setAttribute('role', 'dialog');
	panel.setAttribute('aria-label', 'Exclude an element from translation');

	const title = document.createElement('div');
	title.className = 'gl-picker__title';
	title.textContent = 'Exclude an element from translation';

	const selectorText = document.createElement('div');
	selectorText.className = 'gl-picker__selector';

	const meta = document.createElement('div');
	meta.className = 'gl-picker__meta';

	const levelRow = document.createElement('div');
	levelRow.className = 'gl-picker__row';

	const scopeRow = document.createElement('div');
	scopeRow.className = 'gl-picker__row';

	const actionRow = document.createElement('div');
	actionRow.className = 'gl-picker__row';

	const hint = document.createElement('div');
	hint.className = 'gl-picker__hint';
	hint.textContent = `Click an element to exclude it, or pick the level and scope and press Save. ${modifierLabel(view)}+click skips the layer covering the element. Right-click pins an element in place; right-click anywhere unpins it. Esc or Cancel leaves the page unchanged.`;

	const levelButtons: Array<{ level: Level; button: HTMLButtonElement }> = LEVEL_STEPS.map(
		(level) => {
			const button = document.createElement('button');
			button.type = 'button';
			button.className = 'gl-picker__button';
			button.textContent =
				level === 'element' ? 'This element' : level === 'parent' ? 'Parent' : 'Grandparent';
			button.addEventListener(
				'click',
				(event) => {
					event.preventDefault();
					event.stopPropagation();
					setLevel(level);
				},
				{ signal },
			);

			return { level, button };
		},
	);

	const singleScope = document.createElement('button');
	singleScope.type = 'button';
	singleScope.className = 'gl-picker__button';
	singleScope.textContent = 'Only this element';
	singleScope.addEventListener(
		'click',
		(event) => {
			event.preventDefault();
			event.stopPropagation();
			setScope('single');
		},
		{ signal },
	);

	const similarScope = document.createElement('button');
	similarScope.type = 'button';
	similarScope.className = 'gl-picker__button';
	similarScope.textContent = 'Similar elements';
	similarScope.addEventListener(
		'click',
		(event) => {
			event.preventDefault();
			event.stopPropagation();
			setScope('similar');
		},
		{ signal },
	);

	const cancelButton = document.createElement('button');
	cancelButton.type = 'button';
	cancelButton.className = 'gl-picker__button';
	cancelButton.textContent = 'Cancel';
	cancelButton.addEventListener('click', handleCancel, { signal });

	const saveButton = document.createElement('button');
	saveButton.type = 'button';
	saveButton.className = 'gl-picker__button gl-picker__button--primary';
	saveButton.textContent = 'Save';
	saveButton.addEventListener('click', handleSave, { signal });

	levelRow.append(...levelButtons.map((entry) => entry.button));
	scopeRow.append(singleScope, similarScope);
	actionRow.append(saveButton, cancelButton);
	panel.append(title, selectorText, meta, levelRow, scopeRow, hint, actionRow);
	boxes.append(primaryBox);
	root.append(style, boxes, panel);

	let level: Level = 'element';
	let scope: Scope = 'single';
	let hovered: Element | null = null;
	// A pinned element survives further hovering: the selection stays on it until
	// it is unpinned by a second right-click or the picker closes.
	let pinned: Element | null = null;
	let candidates: SelectorCandidate[] = [];
	let current: SelectorCandidate | null = null;
	let matchElements: Element[] = [];
	// Layers the user skipped with Alt+click, with the inline value they had, so
	// the page is left exactly as it was found when the picker stops.
	const skipped = new Map<
		Element,
		{ style: CSSStyleDeclaration; value: string; priority: string }
	>();

	function isOwnUi(target: Element): boolean {
		return target === host || target.getRootNode() === root;
	}

	function isSkipped(target: Element): boolean {
		for (const layer of skipped.keys()) {
			if (layer === target || layer.contains(target)) {
				return true;
			}
		}

		return false;
	}

	// `instanceof Element` fails for nodes of another realm, and the page under
	// test may be one, so the path is filtered by node type.
	function resolveTarget(event: Event): Element | null {
		for (const entry of event.composedPath()) {
			const node = entry as Node;

			if (node.nodeType !== Node.ELEMENT_NODE) {
				continue;
			}

			const element = node as Element;

			if (isOwnUi(element)) {
				return null;
			}

			if (isSkipped(element)) {
				continue;
			}

			return element;
		}

		return null;
	}

	// `html` and `body` are not offered: excluding them would silently disable
	// translation for the whole page.
	function elementAt(levelValue: Level): Element | null {
		let element = hovered;

		if (levelValue === 'parent') {
			element = element?.parentElement ?? null;
		} else if (levelValue === 'grandparent') {
			element = element?.parentElement?.parentElement ?? null;
		}

		if (element === document.body || element === document.documentElement) {
			return null;
		}

		return element;
	}

	function recompute(): void {
		const element = elementAt(level);

		candidates = [];
		current = null;
		matchElements = [];

		if (element) {
			candidates =
				scope === 'similar'
					? generateSimilarSelectors(element)
					: generateSelectorCandidates(element);

			// An element without look-alikes has no similar selector; the picked
			// element's own selector is the only thing that can be excluded, so
			// the scope falls back instead of leaving the picker without a target.
			if (candidates.length === 0) {
				candidates = generateSelectorCandidates(element);
			}

			current =
				candidates.find((candidate) => candidate.matches === 1) ?? candidates.at(-1) ?? null;
		}

		if (current) {
			try {
				matchElements = [...document.querySelectorAll(current.selector)];
			} catch {
				matchElements = [];
			}
		}

		render();
	}

	function render(): void {
		for (const { level: buttonLevel, button } of levelButtons) {
			button.setAttribute('aria-pressed', String(buttonLevel === level));
		}

		singleScope.setAttribute('aria-pressed', String(scope === 'single'));
		similarScope.setAttribute('aria-pressed', String(scope === 'similar'));
		const scopeTarget = elementAt('element');

		similarScope.disabled =
			scopeTarget === null || generateSimilarSelectors(scopeTarget).length === 0;

		const element = elementAt(level);

		selectorText.textContent = current?.selector ?? '—';
		saveButton.disabled = selection() === null;

		if (!element) {
			meta.textContent =
				pinned === null ? 'Point at an element on the page.' : 'This element cannot be excluded.';
			meta.dataset.tone = pinned === null ? 'muted' : 'error';
			renderBoxes([]);

			return;
		}

		const matches = current?.matches ?? 0;

		meta.dataset.tone = matches === 0 ? 'error' : 'muted';
		meta.textContent =
			matches === 0
				? 'This selector matches no elements.'
				: matches === 1
					? 'Matches 1 element.'
					: `Matches ${matches} elements.`;
		renderBoxes(matchElements);
	}

	function renderBoxes(elements: readonly Element[]): void {
		for (const box of [...boxes.children]) {
			if (box !== primaryBox) {
				box.remove();
			}
		}

		primaryBox.classList.toggle('gl-picker__box--pinned', pinned !== null);

		if (elements.length === 0) {
			primaryBox.hidden = true;

			return;
		}

		const rects = elements
			.slice(0, HIGHLIGHT_LIMIT)
			.map((element) => element.getBoundingClientRect());

		positionBox(primaryBox, rects[0] as DOMRect);

		for (const rect of rects.slice(1)) {
			const box = document.createElement('div');
			box.className = 'gl-picker__box gl-picker__box--match';
			positionBox(box, rect);
			boxes.append(box);
		}

		if (elements.length > HIGHLIGHT_LIMIT) {
			meta.textContent = `${meta.textContent} Showing the first ${HIGHLIGHT_LIMIT}.`;
		}
	}

	function positionBox(box: HTMLElement, rect: DOMRect): void {
		box.hidden = false;
		box.style.left = `${Math.max(0, rect.left)}px`;
		box.style.top = `${Math.max(0, rect.top)}px`;
		box.style.width = `${Math.max(0, rect.width)}px`;
		box.style.height = `${Math.max(0, rect.height)}px`;
	}

	function selection(): ElementPickerSelection | null {
		const element = elementAt(level);

		if (!element || !current || current.matches === 0) {
			return null;
		}

		return {
			selector: current.selector,
			label: labelFor(element),
			matches: current.matches,
			element,
		};
	}

	function emitPreview(): void {
		options.onPreview?.(selection());
	}

	function setLevel(next: Level): void {
		level = next;
		recompute();
		emitPreview();
	}

	function setScope(next: Scope): void {
		scope = next;
		recompute();
		emitPreview();
	}

	function handlePointerMove(event: Event): void {
		const target = resolveTarget(event);

		// Moving over the panel itself keeps the last page element selected, so a
		// click on the page still confirms the element the user was aiming at.
		if (target === null) {
			return;
		}

		// A pinned selection ignores further hovering until it is unpinned.
		if (pinned !== null) {
			return;
		}

		if (target === hovered) {
			return;
		}

		hovered = target;

		recompute();
		emitPreview();
	}

	// The site's own click handling must not run while the picker is open: the
	// click selects, it does not activate the page control underneath.
	function suppress(event: Event): void {
		if (resolveTarget(event) === null) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
	}

	// An element that covers the content, such as a banner or a modal backdrop,
	// captures every hit test at the point. Alt+click takes it out of hit testing
	// for the picker session, so the next hover reaches what it covered; the
	// inline value is restored when the picker stops.
	function skipLayer(event: MouseEvent, target: Element): void {
		suppress(event);

		if (target === document.body || target === document.documentElement) {
			return;
		}

		const style = (target as Element & { style?: CSSStyleDeclaration }).style;

		if (style === undefined) {
			return;
		}

		if (!skipped.has(target)) {
			skipped.set(target, {
				style,
				value: style.getPropertyValue('pointer-events'),
				priority: style.getPropertyPriority('pointer-events'),
			});
			style.setProperty('pointer-events', 'none');
		}

		if (pinned !== null && (pinned === target || target.contains(pinned))) {
			pinned = null;
		}

		hovered = elementBelowPoint(event.clientX, event.clientY);
		// Content under a covering layer is usually `pointer-events: none`, so the
		// revealed element cannot be hovered again; pinning it keeps the selection
		// where the user aimed instead of dropping back to the covering container.
		pinned = hovered;

		recompute();
		emitPreview();
	}

	// The element the picker can reach at the point, refined to the deepest
	// descendant that covers it: covered content is commonly `pointer-events:
	// none`, which no hit test reports, so the visible element is found by
	// geometry inside the reachable container.
	function elementBelowPoint(x: number, y: number): Element | null {
		const fromPoint = (
			document as Document & { elementsFromPoint?: (x: number, y: number) => Element[] }
		).elementsFromPoint;

		if (typeof fromPoint !== 'function') {
			return hovered;
		}

		for (const element of fromPoint.call(document, x, y)) {
			if (!isOwnUi(element) && !isSkipped(element)) {
				return deepestAtPoint(element, x, y);
			}
		}

		return null;
	}

	function deepestAtPoint(start: Element, x: number, y: number): Element {
		let current = start;

		for (;;) {
			let next: Element | null = null;

			for (const child of current.children) {
				if (isOwnUi(child) || isSkipped(child) || !containsPoint(child, x, y)) {
					continue;
				}

				// Later siblings paint above earlier ones, so the last match is the
				// element the user sees at that point.
				next = child;
			}

			if (next === null) {
				return current;
			}

			current = next;
		}
	}

	function containsPoint(element: Element, x: number, y: number): boolean {
		const rect = element.getBoundingClientRect();

		if (rect.width === 0 || rect.height === 0) {
			return false;
		}

		return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
	}

	function restoreSkipped(): void {
		for (const previous of skipped.values()) {
			if (previous.value === '') {
				previous.style.removeProperty('pointer-events');
			} else {
				previous.style.setProperty('pointer-events', previous.value, previous.priority);
			}
		}

		skipped.clear();
	}

	// Clicking an element excludes it, whether or not it was pinned first: the
	// click is the confirmation, so a pin never has to be released to pick
	// something else. Alt+click does not confirm: it uncovers the element below.
	function handleClick(event: Event): void {
		const target = resolveTarget(event);

		if (target === null) {
			return;
		}

		if ((event as MouseEvent).altKey === true) {
			skipLayer(event as MouseEvent, target);

			return;
		}

		suppress(event);

		// An element revealed from under a covering layer is `pointer-events:
		// none`, so a click can only land on it or on its containers. Those clicks
		// confirm the pinned element instead of the container that caught them.
		const insidePinned =
			pinned !== null && (target === pinned || target.contains(pinned) || pinned.contains(target));

		if (!insidePinned && target !== hovered) {
			hovered = target;
			pinned = null;
			recompute();
		}

		const picked = selection();

		if (!picked) {
			return;
		}

		stop();
		options.onConfirm(picked);
	}

	// A right-click pins the hovered element so the selection survives further
	// hovering. Once something is pinned, any right-click unpins it: the pointer
	// may already be far from the pinned element, so requiring the same target
	// would leave the user without an obvious way to release it.
	function handleContextMenu(event: Event): void {
		const target = resolveTarget(event);

		if (pinned !== null) {
			suppress(event);

			pinned = null;
			hovered = target;

			recompute();
			emitPreview();

			return;
		}

		if (target === null || target === document.body || target === document.documentElement) {
			return;
		}

		suppress(event);

		pinned = target;
		hovered = target;

		recompute();
		emitPreview();
	}

	// The panel's Save confirms the current candidate, so the level and scope
	// controls can be applied without aiming at the page again.
	function handleSave(event: Event): void {
		event.preventDefault();
		event.stopPropagation();

		const picked = selection();

		if (!picked) {
			return;
		}

		stop();
		options.onConfirm(picked);
	}

	function handleCancel(event?: Event): void {
		event?.preventDefault();
		event?.stopPropagation();

		stop();
		options.onCancel();
	}

	function handleKeyDown(event: KeyboardEvent): void {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			handleCancel();
		}
	}

	function handleScroll(): void {
		render();
	}

	const listenerOptions = { capture: true, signal } as const;
	const passiveOptions = { capture: true, passive: true, signal } as const;

	view.addEventListener('pointermove', handlePointerMove, passiveOptions);
	view.addEventListener('mousemove', handlePointerMove, passiveOptions);
	view.addEventListener('pointerdown', suppress, { capture: true, signal });
	view.addEventListener('mousedown', suppress, { capture: true, signal });
	view.addEventListener('click', handleClick, { capture: true, signal });
	view.addEventListener('contextmenu', handleContextMenu, { capture: true, signal });
	view.addEventListener('keydown', handleKeyDown, listenerOptions);
	view.addEventListener('scroll', handleScroll, passiveOptions);
	view.addEventListener('resize', handleScroll, passiveOptions);

	document.documentElement.append(host);

	let active = true;

	function stop(): void {
		if (!active) {
			return;
		}

		active = false;
		controller.abort();
		restoreSkipped();
		unregisterOwnedUiElement(host);
		host.remove();
		options.onPreview?.(null);
	}

	recompute();

	return {
		stop,
		isActive: () => active,
		root,
	};
}
