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
		expect(picker.root.querySelector('.gl-picker__meta')?.textContent).toBe('Matches 1 element.');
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

	it('saves the level and scope chosen in the panel', () => {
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

	it('walks up to the parent level', () => {
		const { doc, picker } = setup(
			'<section id="card"><header><span id="title">Title</span></header></section>',
		);

		hover(doc, doc.getElementById('title') as Element);

		const parentButton = [...picker.root.querySelectorAll('button')].find(
			(button) => button.textContent === 'Parent',
		) as HTMLButtonElement;

		parentButton.click();

		expect(picker.root.querySelector('.gl-picker__selector')?.textContent).toBe('#card > header');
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
		expect(picker.root.querySelector('.gl-picker__meta')?.textContent).toBe('Matches 3 elements.');
		expect(picker.root.querySelectorAll('.gl-picker__box--match')).toHaveLength(2);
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

	it('names the skip modifier Option on a Mac', () => {
		const { picker } = setup('<p>Hello.</p>', 'MacIntel');
		const hint = picker.root.querySelector('.gl-picker__hint')?.textContent ?? '';

		expect(hint).toContain('Option+click');
		expect(hint).not.toContain('Alt+click');
	});

	it('names the skip modifier Alt elsewhere', () => {
		const { picker } = setup('<p>Hello.</p>', 'Linux x86_64');
		const hint = picker.root.querySelector('.gl-picker__hint')?.textContent ?? '';

		expect(hint).toContain('Alt+click');
	});

	it('reaches content hidden behind a pointer-events-none overlay', () => {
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
		place(content, box(4, 4, 96, 36));
		place(title, box(8, 8, 60, 20));
		stubElementsFromPoint(doc, [hit, row, doc.body]);

		hover(doc, hit);
		altClick(doc, hit);

		expect(selectorText(picker)).toBe('#title');
		expect(picker.root.querySelector('.gl-picker__box--primary')?.classList).toContain(
			'gl-picker__box--pinned',
		);

		// A click lands on the row, because the covering button and the content are
		// not hit-testable; it still confirms the revealed title.
		click(doc, row);

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0].element).toBe(title);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#title' });
	});

	it('skips the covering layer on an alt click and selects what it hides', () => {
		const { doc, picker, onConfirm } = setup(
			'<div id="overlay"><div id="dialog">Cookie notice</div></div><main id="content"><p>Hello.</p></main>',
		);
		const overlay = doc.getElementById('overlay') as Element;
		const dialog = doc.getElementById('dialog') as Element;
		const content = doc.getElementById('content') as Element;

		stubElementsFromPoint(doc, [dialog, overlay, content, doc.body]);
		hover(doc, dialog);

		const event = altClick(doc, dialog);

		expect(event.defaultPrevented).toBe(true);
		expect((dialog as HTMLElement).style.pointerEvents).toBe('none');
		expect(onConfirm).not.toHaveBeenCalled();
		// The overlay itself still covers the content, so it is what the panel
		// reaches until it is skipped too.
		expect(selectorText(picker)).toBe('#overlay');

		altClick(doc, overlay);

		expect(selectorText(picker)).toBe('#content');
	});

	it('restores every skipped layer when the picker stops', () => {
		const { doc, view, onCancel } = setup(
			'<div id="overlay" style="pointer-events: auto"><div id="dialog">Ad</div></div><main id="content"><p>Hello.</p></main>',
		);
		const overlay = doc.getElementById('overlay') as Element;
		const dialog = doc.getElementById('dialog') as Element;

		stubElementsFromPoint(doc, [dialog, overlay, doc.getElementById('content') as Element]);

		altClick(doc, dialog);
		altClick(doc, overlay);

		const KeyboardEventCtor = (view as unknown as { KeyboardEvent: typeof KeyboardEvent })
			.KeyboardEvent;

		view.dispatchEvent(new KeyboardEventCtor('keydown', { key: 'Escape', bubbles: true }));

		expect(onCancel).toHaveBeenCalledTimes(1);
		expect((dialog as HTMLElement).style.pointerEvents).toBe('');
		expect((overlay as HTMLElement).style.pointerEvents).toBe('auto');
	});

	it('does not skip the page itself on an alt click', () => {
		const { doc, picker, onConfirm } = setup('<main id="content"><p>Hello.</p></main>');

		stubElementsFromPoint(doc, [doc.body]);

		const event = altClick(doc, doc.body);

		expect(event.defaultPrevented).toBe(true);
		expect((doc.body as HTMLElement).style.pointerEvents).toBe('');
		expect(onConfirm).not.toHaveBeenCalled();
		expect(selectorText(picker)).toBe('—');
	});

	it('keeps the revealed element when the page still reports the covering layer', () => {
		const { doc, picker } = setup(
			'<div id="overlay"><div id="dialog">Ad</div></div><main id="content"><p>Hello.</p></main>',
		);
		const dialog = doc.getElementById('dialog') as Element;

		stubElementsFromPoint(doc, [dialog, doc.getElementById('content') as Element]);
		hover(doc, dialog);
		altClick(doc, dialog);

		expect(selectorText(picker)).toBe('#content');

		// A synthetic pointer move that still starts inside the skipped subtree
		// must not move the selection back onto it.
		hover(doc, dialog);

		expect(selectorText(picker)).toBe('#content');
	});
});
