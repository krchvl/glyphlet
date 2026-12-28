// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { discoverTextRuns } from '@/content/page-translation/dom-discovery';
import { createTestDocument } from '@/content/page-translation/testing';

import { createElementPicker } from './picker-controller';

function setup(html: string, platform?: string) {
	const doc = createTestDocument(html);
	const view = doc.defaultView as unknown as Window;

	if (platform !== undefined) {
		Object.defineProperty(view.navigator, 'platform', { configurable: true, value: platform });
	}

	const onConfirm = vi.fn();
	const onCancel = vi.fn();
	const picker = createElementPicker({
		document: doc,
		view,
		theme: 'light',
		onConfirm,
		onCancel,
	});

	return { doc, view, picker, onConfirm, onCancel };
}

function hover(doc: Document, element: Element): void {
	element.dispatchEvent(new doc.defaultView!.Event('pointermove', { bubbles: true }));
}

function click(doc: Document, element: Element): Event {
	const event = new doc.defaultView!.MouseEvent('click', { bubbles: true, cancelable: true });

	element.dispatchEvent(event);

	return event;
}

function altClick(doc: Document, element: Element, x = 10, y = 10): Event {
	const event = new doc.defaultView!.MouseEvent('click', {
		bubbles: true,
		cancelable: true,
		altKey: true,
		clientX: x,
		clientY: y,
	});

	element.dispatchEvent(event);

	return event;
}

function altHover(doc: Document, element: Element, x = 10, y = 10): void {
	element.dispatchEvent(
		new doc.defaultView!.MouseEvent('pointermove', {
			bubbles: true,
			altKey: true,
			clientX: x,
			clientY: y,
		}),
	);
}

function shiftHover(doc: Document, element: Element): void {
	element.dispatchEvent(
		new doc.defaultView!.MouseEvent('pointermove', { bubbles: true, shiftKey: true }),
	);
}

function rightClick(doc: Document, element: Element): Event {
	const event = new doc.defaultView!.MouseEvent('contextmenu', {
		bubbles: true,
		cancelable: true,
	});

	element.dispatchEvent(event);

	return event;
}

// jsdom has no hit testing, so the stack a real browser would return is stubbed.
function stubElementsFromPoint(doc: Document, stack: Element[]): void {
	Object.defineProperty(doc, 'elementsFromPoint', {
		configurable: true,
		value: () => stack,
	});
}

// jsdom reports a zero rect for every element, so layout is stubbed for the
// geometric descent the picker uses inside a reachable container.
function box(left: number, top: number, right: number, bottom: number): DOMRect {
	return {
		left,
		top,
		right,
		bottom,
		x: left,
		y: top,
		width: right - left,
		height: bottom - top,
		toJSON: () => ({}),
	} as DOMRect;
}

function place(element: Element, rect: DOMRect): void {
	Object.defineProperty(element, 'getBoundingClientRect', {
		configurable: true,
		value: () => rect,
	});
}

function selectorText(picker: { root: ShadowRoot }): string | null | undefined {
	return picker.root.querySelector('.gl-picker__selector')?.textContent;
}

function panelButton(picker: { root: ShadowRoot }, label: string): HTMLButtonElement {
	const button = [...picker.root.querySelectorAll('button')].find(
		(candidate) => candidate.textContent === label,
	);

	if (!button) {
		throw new Error(`The panel has no "${label}" button.`);
	}

	return button as HTMLButtonElement;
}

describe('createElementPicker', () => {
	it('mounts its UI in a shadow root marked as Glyphlet-owned', () => {
		const { doc, picker } = setup('<main><p id="text">Hello.</p></main>');

		const host = doc.querySelector('glyphlet-element-picker');

		expect(host).not.toBeNull();
		expect(host?.hasAttribute('data-glyphlet-ignore')).toBe(true);
		expect(picker.root.host).toBe(host);
		expect(picker.root.querySelector('[role="dialog"]')).not.toBeNull();
		expect(picker.isActive()).toBe(true);
	});

	it('never lets the picker UI into discovery', () => {
		const { doc } = setup('<main><p>Hello.</p></main>');

		const runs = discoverTextRuns(doc.body);
		const texts = runs
			.flatMap((run) => run.tokens)
			.filter((token) => token.kind === 'text')
			.map((token) => token.text);

		expect(texts).toEqual(['Hello.']);
	});

	it('offers a selector with its match count once an element is hovered', () => {
		const { doc, picker } = setup(
			'<nav id="menu"><ul><li>One</li><li>Two</li></ul></nav><p id="text">Hello.</p>',
		);
		const item = doc.querySelectorAll('li')[1] as Element;

		hover(doc, item);

		const selector = picker.root.querySelector('.gl-picker__selector')?.textContent;

		expect(selector).toBe('#menu > ul > li:nth-of-type(2)');
		expect(picker.root.querySelector('.gl-picker__meta')?.textContent).toBe(
			'li · Matches 1 element.',
		);
	});

	it('excludes the pinned element on a left click and stops', () => {
		const { doc, picker, onConfirm } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');
		const nav = doc.getElementById('menu') as Element;

		rightClick(doc, nav);
		click(doc, nav);

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#menu', matches: 1 });
		expect(onConfirm.mock.calls[0]?.[0].element).toBe(nav);
		expect(picker.isActive()).toBe(false);
		expect(doc.querySelector('glyphlet-element-picker')).toBeNull();
	});

	it('pins an element on right click even without a preceding hover', () => {
		const { doc, picker } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');
		const nav = doc.getElementById('menu') as Element;

		rightClick(doc, nav);

		expect(picker.root.querySelector('.gl-picker__selector')?.textContent).toBe('#menu');
	});

	it('excludes a hovered element on a left click without any pin', () => {
		const { doc, picker, onConfirm } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');
		const nav = doc.getElementById('menu') as Element;

		hover(doc, nav);
		click(doc, nav);

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#menu' });
		expect(picker.isActive()).toBe(false);
	});

	it('excludes the clicked element even when another element is pinned', () => {
		const { doc, onConfirm } = setup(
			'<nav id="menu"><ul><li>One</li></ul></nav><aside id="side"><p id="text">Hello.</p></aside>',
		);
		const nav = doc.getElementById('menu') as Element;
		const text = doc.getElementById('text') as Element;

		hover(doc, nav);
		rightClick(doc, nav);
		click(doc, text);

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0].element).toBe(text);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#text' });
	});

	it('offers Save directly to the left of Cancel and disables it without a candidate', () => {
		const { picker } = setup('<p>Hello.</p>');
		const labels = [...picker.root.querySelectorAll('button')].map((button) => button.textContent);

		expect(labels.indexOf('Save')).toBe(labels.indexOf('Cancel') - 1);
		expect(panelButton(picker, 'Save').disabled).toBe(true);
		expect(picker.root.querySelector('.gl-picker__hint')?.textContent).toContain('Right-click');
	});

	it('saves the hovered element from the panel without a page click', () => {
		const { doc, picker, onConfirm } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');
		const nav = doc.getElementById('menu') as Element;

		hover(doc, nav);

		expect(panelButton(picker, 'Save').disabled).toBe(false);

		panelButton(picker, 'Save').click();

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#menu', matches: 1 });
		expect(picker.isActive()).toBe(false);
	});

	it('saves the scope chosen in the panel', () => {
		const { doc, picker, onConfirm } = setup(
			'<ul id="feed"><li>One</li><li>Two</li><li>Three</li></ul>',
		);

		hover(doc, doc.querySelectorAll('li')[0] as Element);
		panelButton(picker, 'Similar elements').click();
		panelButton(picker, 'Save').click();

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#feed > li', matches: 3 });
	});

	it('cancels on Escape and removes every listener and the host', () => {
		const { doc, view, onCancel, onConfirm } = setup('<p>Hello.</p>');

		const KeyboardEventCtor = (view as unknown as { KeyboardEvent: typeof KeyboardEvent })
			.KeyboardEvent;

		view.dispatchEvent(new KeyboardEventCtor('keydown', { key: 'Escape', bubbles: true }));

		expect(onCancel).toHaveBeenCalledTimes(1);
		expect(onConfirm).not.toHaveBeenCalled();
		expect(doc.querySelector('glyphlet-element-picker')).toBeNull();

		// After cancellation the page behaves normally again.
		const p = doc.querySelector('p') as Element;

		hover(doc, p);

		expect(doc.querySelector('glyphlet-element-picker')).toBeNull();
	});

	it('swallows page clicks while active so the site action never runs', () => {
		const { doc, onConfirm } = setup('<button id="action">Click</button>');
		const button = doc.getElementById('action') as Element;
		const siteListener = vi.fn();

		button.addEventListener('click', siteListener);

		const event = click(doc, button);

		expect(event.defaultPrevented).toBe(true);
		expect(siteListener).not.toHaveBeenCalled();
		// The click selected the element instead of activating it.
		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0].element).toBe(button);
	});

	it('has no level buttons and steps up with Shift instead', () => {
		const { doc, picker } = setup(
			'<section id="card"><header><span id="title">Title</span></header></section>',
		);
		const labels = [...picker.root.querySelectorAll('button')].map((button) => button.textContent);

		expect(labels).not.toContain('This element');
		expect(labels).not.toContain('Parent');
		expect(labels).not.toContain('Grandparent');

		hover(doc, doc.getElementById('title') as Element);

		expect(selectorText(picker)).toBe('#title');

		shiftHover(doc, doc.getElementById('title') as Element);

		expect(selectorText(picker)).toBe('#card > header');

		// Shift stays on the element that caught the event, so stepping further up
		// is a matter of pointing at a shallower element.
		shiftHover(doc, doc.querySelector('header') as Element);

		expect(selectorText(picker)).toBe('#card');
	});

	it('offers the similar-elements scope for repeated siblings', () => {
		const { doc, picker } = setup(
			'<ul id="feed"><li>One</li><li>Two</li><li>Three</li></ul><p>Hello.</p>',
		);

		hover(doc, doc.querySelectorAll('li')[0] as Element);

		const similar = [...picker.root.querySelectorAll('button')].find(
			(button) => button.textContent === 'Similar elements',
		) as HTMLButtonElement;

		expect(similar.disabled).toBe(false);
		similar.click();

		expect(picker.root.querySelector('.gl-picker__selector')?.textContent).toBe('#feed > li');
		expect(picker.root.querySelector('.gl-picker__meta')?.textContent).toBe(
			'li · Matches 3 elements.',
		);
		expect(picker.root.querySelectorAll('.gl-picker__box--match')).toHaveLength(2);
	});

	it('outlines the picked element even when the selector covers several', () => {
		const { doc, picker } = setup('<ul id="feed"><li>One</li><li>Two</li><li>Three</li></ul>');
		const items = [...doc.querySelectorAll('li')] as Element[];

		place(items[0] as Element, box(0, 0, 100, 10));
		place(items[1] as Element, box(0, 10, 100, 20));
		place(items[2] as Element, box(0, 20, 100, 30));

		hover(doc, items[1] as Element);
		panelButton(picker, 'Similar elements').click();

		const primary = picker.root.querySelector('.gl-picker__box--primary') as HTMLElement;

		expect(primary.style.top).toBe('10px');
	});

	it('keeps the pinned selection while the pointer moves to another element', () => {
		const { doc, picker } = setup(
			'<nav id="menu"><ul><li>One</li></ul></nav><aside id="side"><p id="text">Hello.</p></aside>',
		);
		const nav = doc.getElementById('menu') as Element;

		hover(doc, nav);
		rightClick(doc, nav);

		expect(selectorText(picker)).toBe('#menu');
		expect(picker.root.querySelector('.gl-picker__box--primary')?.classList).toContain(
			'gl-picker__box--pinned',
		);

		hover(doc, doc.getElementById('text') as Element);

		expect(selectorText(picker)).toBe('#menu');
	});

	it('unpins on a second right click on the pinned element', () => {
		const { doc, picker } = setup(
			'<nav id="menu"><ul><li>One</li></ul></nav><aside id="side"><p id="text">Hello.</p></aside>',
		);
		const nav = doc.getElementById('menu') as Element;
		const text = doc.getElementById('text') as Element;

		hover(doc, nav);
		rightClick(doc, nav);
		rightClick(doc, nav);

		expect(picker.root.querySelector('.gl-picker__box--primary')?.classList).not.toContain(
			'gl-picker__box--pinned',
		);

		// Hovering is honoured again once the selection is not pinned.
		hover(doc, text);

		expect(selectorText(picker)).toBe('#text');
	});

	it('keeps the selection when the pin is released over the panel', () => {
		const { doc, picker } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');
		const nav = doc.getElementById('menu') as Element;
		const own = doc.querySelector('glyphlet-element-picker') as Element;

		hover(doc, nav);
		rightClick(doc, nav);

		expect(selectorText(picker)).toBe('#menu');

		// A right click over the picker's own UI resolves to no page element; the
		// element the pin held must stay selected.
		rightClick(doc, own);

		expect(picker.root.querySelector('.gl-picker__box--primary')?.classList).not.toContain(
			'gl-picker__box--pinned',
		);
		expect(selectorText(picker)).toBe('#menu');
	});

	it('keeps its panel in the accessibility tree and hides only the outlines', () => {
		const { doc, picker } = setup('<p>Hello.</p>');
		const host = doc.querySelector('glyphlet-element-picker') as Element;
		const panel = picker.root.querySelector('.gl-picker__panel') as Element;
		const boxes = panel.previousElementSibling as Element;

		expect(host.hasAttribute('aria-hidden')).toBe(false);
		expect(panel.getAttribute('aria-hidden')).toBeNull();
		expect(boxes.getAttribute('aria-hidden')).toBe('true');
	});

	it('unpins on a right click anywhere else on the page', () => {
		const { doc, picker } = setup(
			'<nav id="menu"><ul><li>One</li></ul></nav><aside id="side"><p id="text">Hello.</p></aside>',
		);
		const nav = doc.getElementById('menu') as Element;
		const text = doc.getElementById('text') as Element;

		hover(doc, nav);
		rightClick(doc, nav);
		rightClick(doc, text);

		expect(picker.root.querySelector('.gl-picker__box--primary')?.classList).not.toContain(
			'gl-picker__box--pinned',
		);

		// The right-click that released the pin also becomes the new hover, so the
		// selection moves to the element under the pointer.
		expect(selectorText(picker)).toBe('#text');
	});

	it('unpins when the page background is right-clicked', () => {
		const { doc, picker, onConfirm } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');

		hover(doc, doc.getElementById('menu') as Element);
		rightClick(doc, doc.getElementById('menu') as Element);
		rightClick(doc, doc.body);

		expect(picker.root.querySelector('.gl-picker__box--primary')?.classList).not.toContain(
			'gl-picker__box--pinned',
		);

		// Nothing is pinned and the page itself cannot be picked, so a click
		// confirms nothing.
		click(doc, doc.body);

		expect(onConfirm).not.toHaveBeenCalled();
		expect(selectorText(picker)).toBe('—');
	});

	it('suppresses the page context menu while active', () => {
		const { doc } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');
		const nav = doc.getElementById('menu') as Element;
		const siteListener = vi.fn();

		nav.addEventListener('contextmenu', siteListener);

		const event = rightClick(doc, nav);

		expect(event.defaultPrevented).toBe(true);
		expect(siteListener).not.toHaveBeenCalled();
	});

	it('does not pin the page itself on a right click', () => {
		const { doc, picker, onConfirm } = setup('<main><p>Hello.</p></main>');

		rightClick(doc, doc.body);
		click(doc, doc.body);

		expect(onConfirm).not.toHaveBeenCalled();
		expect(selectorText(picker)).toBe('—');
	});

	it('does not exclude anything when the page itself is clicked', () => {
		const { doc, picker, onConfirm } = setup('<main><p>Hello.</p></main>');

		// `html` and `body` are not offered: excluding them would disable the
		// whole page.
		click(doc, doc.body);

		expect(onConfirm).not.toHaveBeenCalled();
		expect(picker.isActive()).toBe(true);
	});

	it('falls back to the element own selector when no look-alikes remain', () => {
		const { doc, picker, onConfirm } = setup('<ul id="feed"><li>One</li><li>Two</li></ul>');

		hover(doc, doc.querySelectorAll('li')[0] as Element);

		const similar = [...picker.root.querySelectorAll('button')].find(
			(button) => button.textContent === 'Similar elements',
		) as HTMLButtonElement;
		similar.click();

		// Every look-alike disappears while the candidate is on screen.
		for (const item of [...doc.querySelectorAll('li')]) {
			item.remove();
		}

		const feed = doc.getElementById('feed') as Element;

		rightClick(doc, feed);
		click(doc, feed);

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#feed', matches: 1 });
	});

	it('names the modifier Option on a Mac', () => {
		const { picker } = setup('<p>Hello.</p>', 'MacIntel');
		const hint = picker.root.querySelector('.gl-picker__hint')?.textContent ?? '';

		expect(hint).toContain('Hold Option');
		expect(hint).not.toContain('Hold Alt');
	});

	it('names the modifier Alt elsewhere', () => {
		const { picker } = setup('<p>Hello.</p>', 'Linux x86_64');
		const hint = picker.root.querySelector('.gl-picker__hint')?.textContent ?? '';

		expect(hint).toContain('Hold Alt');
	});

	it('reaches content hidden behind a pointer-events-none overlay while the modifier is held', () => {
		// The row pattern: a full-row absolutely positioned button captures every
		// hit test, and the content it covers is pointer-events: none, so no hit
		// test ever reports the title.
		const { doc, picker, onConfirm } = setup(
			'<div id="row"><button id="hit" type="button"></button><span id="content" style="pointer-events: none"><span id="title">GLM 5.3</span></span></div>',
		);
		const row = doc.getElementById('row') as Element;
		const hit = doc.getElementById('hit') as Element;
		const content = doc.getElementById('content') as Element;
		const title = doc.getElementById('title') as Element;

		place(row, box(0, 0, 100, 40));
		place(hit, box(0, 0, 100, 40));
		place(content, box(4, 4, 96, 36));
		place(title, box(8, 8, 60, 20));
		stubElementsFromPoint(doc, [hit, row, doc.body]);

		hover(doc, hit);

		expect(selectorText(picker)).toBe('#hit');

		altHover(doc, hit);

		expect(selectorText(picker)).toBe('#title');

		// The same resolution applies to the click, so the click that lands on the
		// covering button stores the title the user sees.
		altClick(doc, hit);

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0].element).toBe(title);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#title' });
	});

	it('skips a cover inside the branch the modifier resolved', () => {
		// A list-wide overlay paints above the row, so the row is the nearest other
		// branch; the row's own full-width button is still a cover and must not win.
		const { doc, picker } = setup(
			'<div id="list"><div id="row"><button id="hit" type="button"></button><span id="content" style="pointer-events: none"><span id="title">GLM 5.3</span></span></div><div id="listCover"></div></div>',
		);
		const row = doc.getElementById('row') as Element;
		const hit = doc.getElementById('hit') as Element;
		const content = doc.getElementById('content') as Element;
		const title = doc.getElementById('title') as Element;
		const listCover = doc.getElementById('listCover') as Element;

		place(row, box(0, 0, 100, 40));
		place(hit, box(0, 0, 100, 40));
		place(content, box(4, 4, 96, 36));
		place(title, box(8, 8, 60, 20));
		stubElementsFromPoint(doc, [listCover, row, doc.getElementById('list') as Element, doc.body]);

		altHover(doc, listCover);

		expect(selectorText(picker)).toBe('#title');
	});

	it('descends into an element that is not covered', () => {
		const { doc, picker } = setup('<div id="card"><span id="label">Text</span></div>');
		const card = doc.getElementById('card') as Element;
		const label = doc.getElementById('label') as Element;

		place(card, box(0, 0, 100, 40));
		place(label, box(4, 4, 60, 20));
		stubElementsFromPoint(doc, [card, doc.body]);

		altHover(doc, card);

		expect(selectorText(picker)).toBe('#label');
	});

	it('selects the branch behind a backdrop while the modifier is held', () => {
		const { doc, picker } = setup(
			'<div id="overlay"><div id="dialog">Cookie notice</div></div><main id="content"><p>Hello.</p></main>',
		);
		const dialog = doc.getElementById('dialog') as Element;

		place(doc.getElementById('content') as Element, box(0, 0, 200, 200));
		stubElementsFromPoint(doc, [
			dialog,
			doc.getElementById('overlay') as Element,
			doc.getElementById('content') as Element,
			doc.body,
		]);
		hover(doc, dialog);

		expect(selectorText(picker)).toBe('#dialog');

		altHover(doc, dialog);

		expect(selectorText(picker)).toBe('#content');
	});

	it('returns to the covering layer when the modifier is released', () => {
		const { doc, picker } = setup(
			'<div id="overlay"><div id="dialog">Ad</div></div><main id="content"><p>Hello.</p></main>',
		);
		const dialog = doc.getElementById('dialog') as Element;

		stubElementsFromPoint(doc, [dialog, doc.getElementById('content') as Element]);
		altHover(doc, dialog);

		expect(selectorText(picker)).toBe('#content');

		hover(doc, dialog);

		expect(selectorText(picker)).toBe('#dialog');
	});

	it('leaves the page untouched while the modifier is held', () => {
		const { doc, onCancel, view } = setup(
			'<div id="overlay" style="pointer-events: auto"><div id="dialog">Ad</div></div><main id="content"><p>Hello.</p></main>',
		);
		const overlay = doc.getElementById('overlay') as Element;

		stubElementsFromPoint(doc, [doc.getElementById('dialog') as Element, overlay]);
		altHover(doc, doc.getElementById('dialog') as Element);

		expect((overlay as HTMLElement).style.pointerEvents).toBe('auto');

		const KeyboardEventCtor = (view as unknown as { KeyboardEvent: typeof KeyboardEvent })
			.KeyboardEvent;

		view.dispatchEvent(new KeyboardEventCtor('keydown', { key: 'Escape', bubbles: true }));

		expect(onCancel).toHaveBeenCalledTimes(1);
		expect((overlay as HTMLElement).style.pointerEvents).toBe('auto');
	});

	it('keeps the ordinary element when nothing covers it', () => {
		const { doc, picker } = setup(
			'<div id="wrap"><p id="first">First</p><p id="second">Second</p></div>',
		);
		const first = doc.getElementById('first') as Element;

		place(doc.getElementById('wrap') as Element, box(0, 0, 100, 100));
		place(first, box(0, 0, 100, 20));
		stubElementsFromPoint(doc, [first, doc.getElementById('wrap') as Element, doc.body]);

		hover(doc, first);

		expect(selectorText(picker)).toBe('#first');

		altHover(doc, first);

		expect(selectorText(picker)).toBe('#first');
	});

	it('does not pick the page itself with the modifier held', () => {
		const { doc, picker, onConfirm } = setup('<main id="content"><p>Hello.</p></main>');

		stubElementsFromPoint(doc, [doc.body]);
		altHover(doc, doc.body);

		expect(selectorText(picker)).toBe('—');

		altClick(doc, doc.body);

		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('renders its panel in the requested interface language', () => {
		const doc = createTestDocument('<main><p>Hello.</p></main>');
		const view = doc.defaultView as unknown as Window;
		const picker = createElementPicker({
			document: doc,
			view,
			theme: 'light',
			locale: 'de',
			onConfirm: vi.fn(),
			onCancel: vi.fn(),
		});

		expect(picker.root.querySelector('.gl-picker__title')?.textContent).toBe(
			'Element von der Übersetzung ausnehmen',
		);

		picker.stop();
	});
});
