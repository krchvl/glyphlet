// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

import { createDocumentEvent, createTestDocument } from '../testing';
import { createMutationHandler } from './mutation-handler';
import type {
	MutationBatch,
	MutationObserverLike,
	RendererMutationContract,
} from './mutation-handler';

const URL_CHANGE_EVENT = 'glyphlet:url-change';

type Harness = {
	handler: ReturnType<typeof createMutationHandler>;
	doc: Document;
	view: Window;
	root: Element;
	batches: MutationBatch[];
	urlChanges: Array<{ previous: string; current: string }>;
	managed: Set<Node>;
	ownedTargets: Set<Node>;
};

function createHarness(bodyHtml: string): Harness {
	const doc = createTestDocument(bodyHtml);
	const view = doc.defaultView as unknown as Window;
	const root = doc.querySelector('#mutation-root') as Element;
	const batches: MutationBatch[] = [];
	const urlChanges: Harness['urlChanges'] = [];
	const managed = new Set<Node>();
	const ownedTargets = new Set<Node>();

	const contract: RendererMutationContract = {
		isRendererManagedNode: (node) => managed.has(node),
		// The stub mirrors the real contract shape: only a text update matching
		// the renderer's tracked expectation counts as its own mutation.
		isExpectedRendererMutation: (record) =>
			record.type === 'characterData' && record.target.nodeValue === 'glyphlet-expected',
		takeOwnedDomTargets: () => {
			const targets = new Set(ownedTargets);
			ownedTargets.clear();
			return targets;
		},
	};

	const handler = createMutationHandler({
		root,
		view,
		MutationObserver: (view as unknown as { MutationObserver: MutationObserverLike })
			.MutationObserver,
		renderer: contract,
		callbacks: {
			onBatch: (batch) => batches.push(batch),
			onUrlChange: (previous, current) => urlChanges.push({ previous, current }),
		},
		urlChangeEventName: URL_CHANGE_EVENT,
	});

	return { handler, doc, view, root, batches, urlChanges, managed, ownedTargets };
}

function flushMicrotasks(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

it.each(['html', 'body'])('tracks inherited lang on %s only while started', async (tag) => {
	const harness = createHarness('<div id="mutation-root"><p>Hello.</p></div>');
	const ancestor = harness.doc.querySelector(tag)!;

	harness.handler.start();
	ancestor.setAttribute('lang', 'en');
	await flushMicrotasks();

	expect(harness.batches).toHaveLength(1);
	expect(harness.batches[0]!.languageChangedContainers).toEqual([harness.root]);

	harness.handler.stop();
	ancestor.setAttribute('lang', 'es');
	await flushMicrotasks();
	expect(harness.batches).toHaveLength(1);

	harness.handler.start();
	ancestor.setAttribute('lang', 'fr');
	await flushMicrotasks();
	expect(harness.batches).toHaveLength(2);
	harness.handler.stop();
});

it('reports the container when an attribute change reveals hidden content', async () => {
	const harness = createHarness(
		'<div id="mutation-root"><section id="panel" style="display: none">Hidden text.</section></div>',
	);
	const panel = harness.doc.getElementById('panel') as HTMLElement;

	harness.handler.start();
	panel.style.display = 'block';
	await new Promise((resolve) => setTimeout(resolve, 0));

	expect(harness.batches).toHaveLength(1);
	expect(harness.batches[0]?.visibilityChangedContainers.map((el) => el.id)).toEqual(['panel']);

	harness.handler.stop();
});

it('ignores attribute changes that do not flip visibility after the baseline', async () => {
	const harness = createHarness('<div id="mutation-root"><p id="target">Visible text.</p></div>');
	const target = harness.doc.getElementById('target') as HTMLElement;

	harness.handler.start();

	// The first observed attribute mutation on a visible, text-bearing
	// element emits one baseline rescan so an unseen reveal is never missed.
	target.className = 'initial';
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(harness.batches).toHaveLength(1);

	target.className = 'hovered';
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(harness.batches).toHaveLength(1);

	harness.handler.stop();
});

it('reports a container once when a drawer becomes visible through aria-hidden', async () => {
	const harness = createHarness(
		'<div id="mutation-root"><div id="drawer" aria-hidden="true" style="visibility: hidden"><p>Menu item.</p></div></div>',
	);
	const drawer = harness.doc.getElementById('drawer') as HTMLElement;

	harness.handler.start();

	drawer.removeAttribute('aria-hidden');
	drawer.style.visibility = 'visible';
	await new Promise((resolve) => setTimeout(resolve, 0));

	expect(harness.batches).toHaveLength(1);
	expect(harness.batches[0]?.visibilityChangedContainers).toHaveLength(1);

	harness.handler.stop();
});

it('reports a tracked hidden element revealed through an ancestor attribute change', async () => {
	const harness = createHarness(
		'<div id="mutation-root"><div id="menu" style="display: none"><div id="panel"><p>Menu item.</p></div></div></div>',
	);
	const menu = harness.doc.getElementById('menu') as HTMLElement;
	const panel = harness.doc.getElementById('panel') as HTMLElement;

	harness.handler.start();
	harness.handler.trackHiddenElements([panel]);

	menu.style.display = 'block';
	await flushMicrotasks();

	expect(harness.batches).toHaveLength(1);
	expect(harness.batches[0]?.revealedContainers.map((el) => el.id)).toContain('panel');
	expect(harness.batches[0]?.visibilityChangedContainers.map((el) => el.id)).not.toContain('panel');

	harness.handler.stop();
});

it('reports a tracked hidden element when aria-expanded flips on an ancestor', async () => {
	const harness = createHarness(
		'<div id="mutation-root"><div id="menu" style="display: none"><div id="panel"><p>Menu item.</p></div></div></div>',
	);
	const menu = harness.doc.getElementById('menu') as HTMLElement;
	const panel = harness.doc.getElementById('panel') as HTMLElement;

	harness.handler.start();
	harness.handler.trackHiddenElements([panel]);

	menu.setAttribute('aria-expanded', 'true');
	menu.style.display = 'block';
	await flushMicrotasks();

	expect(harness.batches).toHaveLength(1);
	expect(harness.batches[0]?.revealedContainers.map((el) => el.id)).toContain('panel');

	harness.handler.stop();
});

it('does not report a tracked element that stays hidden through an ancestor change', async () => {
	const harness = createHarness(
		'<div id="mutation-root"><nav id="nav"><button>World</button><div id="panel" style="display: none">Menu item.</div></nav></div>',
	);
	const nav = harness.doc.getElementById('nav') as HTMLElement;
	const panel = harness.doc.getElementById('panel') as HTMLElement;

	harness.handler.start();
	harness.handler.trackHiddenElements([panel]);

	nav.classList.add('open');
	await flushMicrotasks();

	for (const batch of harness.batches) {
		expect(batch.visibilityChangedContainers.map((el) => el.id)).not.toContain('panel');
	}

	harness.handler.stop();
});

it('stops tracking an element after reporting its reveal', async () => {
	const harness = createHarness(
		'<div id="mutation-root"><div id="menu" style="display: none"><div id="panel"><p>Menu item.</p></div></div></div>',
	);
	const menu = harness.doc.getElementById('menu') as HTMLElement;
	const panel = harness.doc.getElementById('panel') as HTMLElement;

	harness.handler.start();
	harness.handler.trackHiddenElements([panel]);

	menu.style.display = 'block';
	await flushMicrotasks();

	const reportedAfterFirst = harness.batches.reduce(
		(count, batch) => count + batch.revealedContainers.filter((el) => el.id === 'panel').length,
		0,
	);
	expect(reportedAfterFirst).toBe(1);

	// A later ancestor mutation must not re-report the already-revealed panel.
	menu.style.display = 'none';
	menu.style.display = 'block';
	await flushMicrotasks();

	const reportedAfterSecond = harness.batches.reduce(
		(count, batch) => count + batch.revealedContainers.filter((el) => el.id === 'panel').length,
		0,
	);
	expect(reportedAfterSecond).toBe(reportedAfterFirst);

	harness.handler.stop();
});

describe('createMutationHandler', () => {
	it('checks visibility once per element for a burst of attribute changes', async () => {
		const { handler, root, view, batches } = createHarness(
			'<div id="mutation-root"><p id="target">Visible text.</p><div id="hidden" hidden>Hidden text.</div></div>',
		);
		const target = root.querySelector('#target')!;
		const hidden = root.querySelector('#hidden')!;
		const styles = vi.spyOn(view, 'getComputedStyle');
		handler.start();
		handler.trackHiddenElements([hidden]);

		for (let index = 0; index < 100; index += 1) {
			target.setAttribute('class', `state-${index}`);
		}

		await flushMicrotasks();

		expect(batches).toHaveLength(1);
		expect(batches[0]!.visibilityChangedContainers).toEqual([target]);
		expect(styles.mock.calls.filter(([element]) => element === target)).toHaveLength(1);
		handler.stop();
	});

	it('reclaims detached hidden elements before tracking replacement panels', async () => {
		const { handler, root, doc, batches } = createHarness('<div id="mutation-root"></div>');
		handler.start();
		const oldPanels: Element[] = [];

		for (let index = 0; index < 256; index += 1) {
			const panel = doc.createElement('div');
			panel.hidden = true;
			panel.textContent = `Hidden panel ${index}`;
			root.appendChild(panel);
			oldPanels.push(panel);
		}

		handler.trackHiddenElements(oldPanels);
		await flushMicrotasks();
		for (const panel of oldPanels) {
			panel.remove();
		}

		const replacement = doc.createElement('div');
		replacement.hidden = true;
		replacement.textContent = 'Replacement panel';
		root.appendChild(replacement);
		handler.trackHiddenElements([replacement]);
		await flushMicrotasks();
		batches.length = 0;

		replacement.hidden = false;
		await flushMicrotasks();

		expect(batches.flatMap((batch) => batch.revealedContainers)).toContain(replacement);
		handler.stop();
	});

	it('reports a visible panel even when it remains aria-hidden', async () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><div id="panel" aria-hidden="true" style="display: none">Panel text.</div></div>',
		);
		const panel = root.querySelector('#panel') as HTMLElement;
		handler.start();
		handler.trackHiddenElements([panel]);

		panel.style.display = 'block';
		await flushMicrotasks();

		expect(batches.flatMap((batch) => batch.revealedContainers)).toEqual([panel]);
		handler.stop();
	});

	it('keeps tracking a hidden descendant while an ancestor remains hidden', async () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><div id="menu" style="display: none"><div id="panel">Hidden text.</div></div></div>',
		);
		const menu = root.querySelector('#menu') as HTMLElement;
		const panel = root.querySelector('#panel')!;
		handler.start();
		handler.trackHiddenElements([panel]);

		menu.classList.add('still-closed');
		await flushMicrotasks();
		expect(batches.flatMap((batch) => batch.revealedContainers)).toEqual([]);

		menu.style.display = 'block';
		await flushMicrotasks();
		expect(batches.flatMap((batch) => batch.revealedContainers)).toEqual([panel]);
		handler.stop();
	});

	it('reports external text changes on unmanaged nodes', async () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		root.querySelector('#a')!.firstChild!.nodeValue = 'Website edit';

		await flushMicrotasks();

		expect(batches).toHaveLength(1);
		expect(batches[0]!.changedTextNodes).toEqual([root.querySelector('#a')!.firstChild]);
		expect(batches[0]!.addedNodes).toEqual([]);
		expect(batches[0]!.removedNodes).toEqual([]);
	});

	it('coalesces repeated changes to the same node into one batch entry', async () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		const textNode = root.querySelector('#a')!.firstChild!;
		textNode.nodeValue = 'First edit';
		textNode.nodeValue = 'Second edit';

		await flushMicrotasks();

		expect(batches).toHaveLength(1);
		expect(batches[0]!.changedTextNodes).toEqual([textNode]);
	});

	it('does not report renderer-owned text updates', async () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		root.querySelector('#a')!.firstChild!.nodeValue = 'glyphlet-expected';

		await flushMicrotasks();

		expect(batches).toHaveLength(0);
	});

	it('does not report website edits inside renderer-managed nodes', async () => {
		const { handler, root, batches, managed } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		const textNode = root.querySelector('#a')!.firstChild!;
		managed.add(textNode);
		textNode.nodeValue = 'Website edit of translated content';

		await flushMicrotasks();

		expect(batches).toHaveLength(0);
	});

	it('reports website-added nodes and skips renderer-owned additions', async () => {
		const { handler, root, batches, managed } = createHarness(
			'<div id="mutation-root"><div id="a"></div><div id="b"></div></div>',
		);
		handler.start();

		const own = root.ownerDocument.createElement('span');
		managed.add(own);
		root.querySelector('#a')!.appendChild(own);

		const website = root.ownerDocument.createElement('section');
		root.querySelector('#b')!.appendChild(website);

		await flushMicrotasks();

		expect(batches).toHaveLength(1);
		expect(batches[0]!.addedNodes).toEqual([website]);
	});

	it('reports removed renderer-owned nodes so the consumer can reconcile them', async () => {
		const { handler, root, batches, managed } = createHarness(
			'<div id="mutation-root"><p id="a">Translated text</p></div>',
		);
		handler.start();

		const applied = root.querySelector('#a')!.firstChild!;
		managed.add(applied);
		applied.remove();

		await flushMicrotasks();

		expect(batches).toHaveLength(1);
		expect(batches[0]!.removedNodes).toEqual([applied]);
	});

	it('reports moved nodes on both sides and leaves connectivity to the consumer', async () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><div id="a"><p id="moved">Text</p></div><div id="b"></div></div>',
		);
		handler.start();

		const moved = root.querySelector('#moved')!;
		root.querySelector('#b')!.appendChild(moved);

		await flushMicrotasks();

		expect(batches).toHaveLength(1);
		expect(batches[0]!.removedNodes).toContain(moved);
		expect(batches[0]!.addedNodes).toContain(moved);
		expect(moved.isConnected).toBe(true);
	});

	it('flushes pending website changes before an owned operation', async () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		root.querySelector('#a')!.firstChild!.nodeValue = 'Website edit';

		handler.runOwnedDomOperation(() => undefined);
		await flushMicrotasks();

		expect(batches).toHaveLength(1);
		expect(batches[0]!.changedTextNodes).toHaveLength(1);
	});

	it('drains owned-operation records through the owned-target set', () => {
		const { handler, root, batches, ownedTargets } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p><p id="b"></p></div>',
		);
		handler.start();

		const target = root.querySelector('#b')!;
		const inserted = root.ownerDocument.createElement('span');

		handler.runOwnedDomOperation(() => {
			// The real renderer sink reports the inserted node and its parent.
			ownedTargets.add(inserted);
			ownedTargets.add(target);
			target.appendChild(inserted);
		});

		expect(batches).toHaveLength(0);
	});

	it('does not attribute a same-parent site insertion to the owned operation', () => {
		const { handler, root, batches, ownedTargets } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p><div id="b"></div></div>',
		);
		handler.start();

		const parent = root.querySelector('#b')!;
		const own = root.ownerDocument.createElement('span');
		const site = root.ownerDocument.createElement('section');

		handler.runOwnedDomOperation(() => {
			ownedTargets.add(own);
			ownedTargets.add(parent);
			parent.appendChild(own);

			// A custom element lifecycle callback mutating the same parent
			// synchronously during the operation.
			parent.appendChild(site);
		});

		expect(batches).toHaveLength(1);
		expect(batches[0]!.addedNodes).toEqual([site]);
	});

	it('classifies unexpected drained records as website changes instead of dropping them', () => {
		const { handler, root, batches } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		const textNode = root.querySelector('#a')!.firstChild!;

		handler.runOwnedDomOperation(() => {
			// Simulates a custom element lifecycle callback mutating an unmanaged
			// node synchronously during a renderer operation.
			textNode.nodeValue = 'Custom element edit';
		});

		expect(batches).toHaveLength(1);
		expect(batches[0]!.changedTextNodes).toEqual([textNode]);
	});

	it('detects URL changes through the MAIN-world hook event and deduplicates one URL', () => {
		const { handler, doc, urlChanges } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		doc.defaultView!.history.pushState({}, '', '/spa-page-1');
		doc.dispatchEvent(createDocumentEvent(doc, URL_CHANGE_EVENT));

		expect(urlChanges).toHaveLength(1);
		expect(urlChanges[0]!.current).toContain('/spa-page-1');

		doc.dispatchEvent(createDocumentEvent(doc, URL_CHANGE_EVENT));
		expect(urlChanges).toHaveLength(1);

		doc.defaultView!.history.pushState({}, '', '/spa-page-2');
		doc.dispatchEvent(createDocumentEvent(doc, URL_CHANGE_EVENT));
		expect(urlChanges).toHaveLength(2);
	});

	it('does not detect URL changes for untracked event names', () => {
		const { handler, doc, urlChanges } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();

		doc.defaultView!.history.pushState({}, '', '/spa-page-3');
		doc.dispatchEvent(createDocumentEvent(doc, 'other:url-change'));

		expect(urlChanges).toHaveLength(0);
	});

	it('stops reporting and receiving events after stop()', async () => {
		const { handler, root, batches, urlChanges, doc } = createHarness(
			'<div id="mutation-root"><p id="a">Source text</p></div>',
		);
		handler.start();
		handler.stop();

		root.querySelector('#a')!.firstChild!.nodeValue = 'Website edit';
		doc.defaultView!.history.pushState({}, '', '/after-stop');
		doc.dispatchEvent(createDocumentEvent(doc, URL_CHANGE_EVENT));

		await flushMicrotasks();

		expect(batches).toHaveLength(0);
		expect(urlChanges).toHaveLength(0);
	});
});
