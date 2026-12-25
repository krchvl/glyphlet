// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { discoverTextRuns } from '@/content/page-translation/dom-discovery';
import { createTestDocument } from '@/content/page-translation/testing';

import { createElementPicker } from './picker-controller';

function setup(html: string) {
	const doc = createTestDocument(html);
	const view = doc.defaultView as unknown as Window;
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

	it('confirms the hovered element and stops', () => {
		const { doc, picker, onConfirm } = setup('<nav id="menu"><ul><li>One</li></ul></nav>');
		const nav = doc.getElementById('menu') as Element;

		hover(doc, nav);
		(picker.root.querySelector('.gl-picker__button--primary') as HTMLButtonElement).click();

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onConfirm.mock.calls[0]?.[0]).toMatchObject({ selector: '#menu', matches: 1 });
		expect(onConfirm.mock.calls[0]?.[0].element).toBe(nav);
		expect(picker.isActive()).toBe(false);
		expect(doc.querySelector('glyphlet-element-picker')).toBeNull();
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
		const { doc } = setup('<button id="action">Click</button>');
		const button = doc.getElementById('action') as Element;
		const siteListener = vi.fn();

		button.addEventListener('click', siteListener);
		const event = new doc.defaultView!.MouseEvent('click', { bubbles: true, cancelable: true });

		button.dispatchEvent(event);

		expect(event.defaultPrevented).toBe(true);
		expect(siteListener).not.toHaveBeenCalled();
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

	it('refuses to confirm a selector that matches nothing', () => {
		const { doc, picker, onConfirm } = setup('<ul id="feed"><li>One</li><li>Two</li></ul>');

		hover(doc, doc.querySelectorAll('li')[0] as Element);

		const similar = [...picker.root.querySelectorAll('button')].find(
			(button) => button.textContent === 'Similar elements',
		) as HTMLButtonElement;
		similar.click();

		// Every look-alike disappears after the candidate was computed.
		for (const item of [...doc.querySelectorAll('li')]) {
			item.remove();
		}

		hover(doc, doc.getElementById('feed') as Element);
		similar.click();

		const meta = picker.root.querySelector('.gl-picker__meta') as HTMLElement;
		const confirm = picker.root.querySelector('.gl-picker__button--primary') as HTMLButtonElement;

		expect(meta.textContent).toBe('This selector matches no elements.');
		expect(confirm.disabled).toBe(true);

		confirm.click();

		expect(onConfirm).not.toHaveBeenCalled();
	});
});
