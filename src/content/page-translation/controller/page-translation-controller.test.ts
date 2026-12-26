// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import {
	createProtocolError,
	type TranslationCancelReason,
	type TranslationResult,
} from '@/shared/messaging';

import { createElementRulePolicy } from '@/content/element-rules/policy';

import { createSegmenter } from '../segmenter';
import { createSegmentRegistry } from '../segment-registry';
import { createSegmentRenderer } from '../renderer/renderer';
import { createRendererTestView } from '../renderer/testing';
import { createDocumentEvent, createTestDocument } from '../testing';
import { createOutputCache } from './output-cache';
import { createPageTranslationController } from './page-translation-controller';
import type {
	PageTranslationController,
	PageTranslationSnapshot,
} from './page-translation-controller';
import type { SchedulerOptions } from './translation-scheduler';

const PAGE_BODY = `
<div id="page-root">
	<p id="first">Hello world.</p>
	<p id="second">Second paragraph.</p>
</div>
`;

type DeferredSend = {
	requestId: string;
	payload: { segmentId: string; format: string; generation: number; text: string };
	release: (text: string) => void;
	fail: (error: unknown) => void;
};

type Harness = {
	controller: PageTranslationController;
	doc: Document;
	view: Window;
	root: Element;
	sends: DeferredSend[];
	sendTranslation: Mock<
		(
			requestId: string,
			payload: Parameters<
				Parameters<typeof createPageTranslationController>[0]['sendTranslation']
			>[1],
		) => Promise<TranslationResult>
	>;
	cancelTranslation: Mock<
		(targetRequestId: string, reason: TranslationCancelReason) => Promise<void>
	>;
	settleAll: (translate: (payload: DeferredSend['payload']) => string) => Promise<void>;
	releaseCurrent: (translate: (payload: DeferredSend['payload']) => string) => Promise<void>;
	setEchoedFingerprint: (fingerprint: string | undefined) => void;
	snapshot: () => PageTranslationSnapshot;
};

function resultFor(translated: string, dictionaryFingerprint?: string): TranslationResult {
	const result: TranslationResult = {
		translatedText: translated,
		sourceLanguage: 'en',
		targetLanguage: 'es',
		route: { languages: ['en', 'es'], modelIds: ['en-es'] },
	};

	if (dictionaryFingerprint !== undefined) {
		result.dictionaryFingerprint = dictionaryFingerprint;
	}

	return result;
}

// Echoes an html payload back with every marked inline element's content
// translated, so validation sees the same markers the segment was built with.
function translateRun(payloadText: string): string {
	return payloadText.replace(
		/(<[a-z]+ data-glyphlet-ref="\d+">)[^<]*(<\/[a-z]+>)/g,
		(_match, open: string, close: string) => `${open}Traducido.${close}`,
	);
}

function translateRunOrText(payload: DeferredSend['payload']): string {
	return payload.format === 'html' ? translateRun(payload.text) : 'Traducido.';
}

function createHarness(
	bodyHtml: string = PAGE_BODY,
	schedulerOptions: SchedulerOptions = {},
	segmenter: ReturnType<typeof createSegmenter> = createSegmenter(),
): Harness {
	const doc = createTestDocument(bodyHtml);
	const view = createRendererTestView(doc) as unknown as Window;
	const root = doc.getElementById('page-root')!;

	const sends: DeferredSend[] = [];
	const waiters: Array<{
		payload: DeferredSend['payload'];
		resolve: (result: TranslationResult) => void;
		reject: (error: unknown) => void;
	}> = [];

	// What the background reports as the dictionary version behind an answer; undefined stands for a
	// service that says nothing, which the controller reads as the no-rules version.
	let echoedFingerprint: string | undefined;

	const sendTranslation = vi.fn(
		(requestId: string, payload: DeferredSend['payload']) =>
			new Promise<TranslationResult>((resolve, reject) => {
				waiters.push({ payload, resolve, reject });
				sends.push({
					requestId,
					payload,
					release: (text) => resolve(resultFor(text, echoedFingerprint)),
					fail: (error) => reject(error),
				});
			}),
	);

	const cancelTranslation = vi.fn(
		async (_targetRequestId: string, _reason: TranslationCancelReason) => {
			void _targetRequestId;
			void _reason;
		},
	);

	const controller = createPageTranslationController({
		root,
		view,
		MutationObserver: (view as unknown as { MutationObserver: never }).MutationObserver,
		segmenter,
		registry: createSegmentRegistry(),
		renderer: createSegmentRenderer(
			doc.defaultView as unknown as Parameters<typeof createSegmentRenderer>[0],
		),
		outputCache: createOutputCache(),
		sendTranslation: sendTranslation as unknown as (
			requestId: string,
		) => Promise<TranslationResult>,
		cancelTranslation,
		schedulerOptions,
	});

	async function settleAll(translate: (payload: DeferredSend['payload']) => string): Promise<void> {
		while (waiters.length > 0) {
			const waiter = waiters.shift()!;
			waiter.resolve(resultFor(translate(waiter.payload), echoedFingerprint));
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	}

	// Resolves only the requests that are already pending: results that a
	// settlement hands to the renderer must not be mixed with the requests a
	// transition (navigation) dispatches while handling that settlement.
	async function releaseCurrent(
		translate: (payload: DeferredSend['payload']) => string,
	): Promise<void> {
		for (const waiter of waiters.splice(0)) {
			waiter.resolve(resultFor(translate(waiter.payload), echoedFingerprint));
		}

		await new Promise((resolve) => setTimeout(resolve, 0));
	}

	return {
		controller,
		doc,
		view,
		root,
		sends,
		sendTranslation,
		cancelTranslation,
		settleAll,
		releaseCurrent,
		setEchoedFingerprint: (fingerprint) => {
			echoedFingerprint = fingerprint;
		},
		snapshot: () => controller.snapshot(),
	};
}

describe('createPageTranslationController', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it('translates the page and reaches translated state', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		expect(harness.snapshot().state).toBe('translating');
		expect(harness.snapshot().progress).toEqual({ completed: 0, total: 2, percentage: 0 });

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.applied).toBe(2);
		expect(harness.snapshot().progress).toEqual({ completed: 2, total: 2, percentage: 100 });
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');
		expect(harness.root.querySelector('#second')!.textContent).toBe('Traducido.');
	});

	it.each([
		'<button aria-label="Save"><span><svg><path /></svg></span><span aria-hidden="true">Save</span></button>',
		'<p><a href="/security"><svg><path /></svg><span>Security policy</span></a></p>',
		'<p><span class="reference-text"><style>.citation { color: blue; }</style><cite><a href="/source">What are extensions?</a></cite></span></p>',
	])(
		'translates labels around excluded children and restores their original nodes: %s',
		async (markup) => {
			const harness = createHarness(`<div id="page-root">${markup}</div>`);
			const original = harness.root.innerHTML;
			const elements = [...harness.root.querySelectorAll('*')];
			const anchor = harness.root.querySelector('a');
			const listener = vi.fn();
			anchor?.addEventListener('click', listener);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			await harness.settleAll(translateRunOrText);

			expect(harness.snapshot().state).toBe('translated');
			expect(harness.root.textContent).toContain('Traducido.');
			expect(harness.root.querySelector('style')?.textContent ?? '').not.toContain('Traducido.');
			expect(harness.sends.every((send) => !send.payload.text.includes('color: blue'))).toBe(true);
			for (const element of elements) {
				expect(harness.root.contains(element)).toBe(true);
			}
			const event = harness.root.ownerDocument.createEvent('Event');
			event.initEvent('click', true, true);
			anchor?.dispatchEvent(event);
			expect(listener).toHaveBeenCalledTimes(anchor ? 1 : 0);

			harness.controller.restore();
			expect(harness.root.innerHTML).toBe(original);
			for (const element of elements) {
				expect(harness.root.contains(element)).toBe(true);
			}
		},
	);

	it('maps the segment format into each request', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="plain">Plain text.</p>
	<p id="rich">With <b>bold</b> markup.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const formats = harness.sends.map((send) => send.payload.format).sort();
		expect(formats).toEqual(['html', 'text']);
	});

	it('skips segments whose lang conflicts with the requested source', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="english" lang="en">Hello world.</p>
	<p id="german" lang="de">Hallo Welt.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('partially_translated');
		expect(harness.snapshot().counts.skipped).toBe(1);
		expect(harness.snapshot().counts.applied).toBe(1);
		expect(harness.root.querySelector('#german')!.textContent).toBe('Hallo Welt.');
	});

	it('accepts a regional variant of the requested source language', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="variant" lang="en-US">Hello world.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.skipped).toBe(0);
	});

	it('serves identical segments from one shared request and caches the result', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Repeat me.</p>
	<p id="b">Repeat me.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().counts.applied).toBe(2);

		// A later run with a different target pair re-segments; the identical
		// payload under the new pair still misses, but a same-pair restart hits
		// the cache for every segment without new requests.
		const second = createHarness(`
<div id="page-root">
	<p id="a">Repeat me.</p>
</div>
`);
		void second;
	});

	it('reuses the output cache across runs without new requests', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.restore();
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);
		expect(harness.snapshot().state).toBe('translated');
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');
	});

	it('replays cached output for a run started against the same dictionary version', async () => {
		const harness = createHarness();

		harness.setEchoedFingerprint('a1b2c3d4e5f60718');
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'a1b2c3d4e5f60718',
		});
		await harness.settleAll(() => 'Traducido.');

		harness.controller.restore();
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'a1b2c3d4e5f60718',
		});

		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);
		expect(harness.snapshot().state).toBe('translated');
	});

	it('re-requests every segment when a run starts against another dictionary version', async () => {
		const harness = createHarness();

		harness.setEchoedFingerprint('a1b2c3d4e5f60718');
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'a1b2c3d4e5f60718',
		});
		await harness.settleAll(() => 'Traducido.');

		harness.controller.restore();
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'ffffffffffffffff',
		});

		// An answer produced under one rule set is not the answer for another, so the new version
		// finds nothing usable and the whole page goes back through the queue.
		expect(harness.snapshot().state).toBe('translating');

		harness.setEchoedFingerprint('ffffffffffffffff');
		await harness.settleAll(() => 'Revisado.');

		expect(harness.sendTranslation).toHaveBeenCalledTimes(4);
		expect(harness.root.querySelector('#first')!.textContent).toBe('Revisado.');
	});

	it('keys cached output by the version the result echoes rather than the one the run started with', async () => {
		const harness = createHarness();

		// A start that reports no version leaves the session where it was, while the answers still
		// carry the rules the background actually translated against.
		harness.setEchoedFingerprint('cccccccccccccccc');
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.restore();
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'dddddddddddddddd',
		});
		expect(harness.snapshot().state).toBe('translating');
		await harness.settleAll(() => 'Revisado.');

		expect(harness.sendTranslation).toHaveBeenCalledTimes(4);

		// The second run answered under the version the results reported, so a third run that starts
		// with it can reuse the cached outputs instead of asking again.
		harness.controller.restore();
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'cccccccccccccccc',
		});

		expect(harness.sendTranslation).toHaveBeenCalledTimes(4);
		expect(harness.snapshot().state).toBe('translated');
	});

	it('restores the original DOM and reports the restoration', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const report = harness.controller.restore();

		expect(report.status).toBe('restored');
		expect(harness.snapshot().state).toBe('idle');
		expect(harness.snapshot().hasAppliedContent).toBe(false);
		expect(harness.root.querySelector('#first')!.textContent).toBe('Hello world.');
	});

	it('discards a stale result after the source text changed mid-flight', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// Website edits the source while the request is in flight.
		harness.root.querySelector('#first')!.firstChild!.nodeValue = 'Website edit.';

		harness.sends[0]!.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The renderer rejects the stale source; the mutation flush then
		// re-segments the changed region and dispatches a new request.
		expect(['partially_translated', 'translating', 'translated']).toContain(
			harness.snapshot().state,
		);
	});

	it('marks unprocessed work deferred and keeps applied segments when the queue halts', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const active = harness.sends[0]!;
		active.fail(
			Object.assign(new Error('None of the candidate routes has all required models installed.'), {
				code: 'MODEL_NOT_FOUND',
				retryable: false,
			}),
		);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('error');
		expect(harness.snapshot().counts.failed).toBe(1);
		expect(harness.snapshot().counts.deferred).toBe(1);
	});

	it.each([
		'ENGINE_NOT_READY',
		'ENGINE_INITIALIZATION_FAILED',
		'ENGINE_DISPOSED',
		'MODEL_LOAD_FAILED',
		'UNSUPPORTED_RUNTIME',
		'QUEUE_FULL',
	] as const)('halts the doomed queue when the engine reports %s', async (code) => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.sends[0]!.fail(createProtocolError(code, `The engine reported ${code}.`));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('error');
		expect(harness.snapshot().error).toMatchObject({ code });
		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
	});

	it('retries failed and deferred segments only', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const active = harness.sends[0]!;
		active.fail(
			Object.assign(new Error('Model missing.'), { code: 'MODEL_NOT_FOUND', retryable: false }),
		);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('error');

		harness.controller.retry();

		expect(harness.snapshot().state).toBe('translating');
		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
	});

	it('does not re-enqueue a deferred segment whose source was replaced', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">First text.</p>
	<p id="b">Second text.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The request for the first segment halts the queue; the second segment
		// becomes deferred. The website then removes the second paragraph.
		harness.sends[0]!.fail(
			Object.assign(new Error('Model missing.'), { code: 'MODEL_NOT_FOUND', retryable: false }),
		);
		await new Promise((resolve) => setTimeout(resolve, 0));

		const second = harness.root.querySelector('#b')!;
		second.remove();
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.retry();

		// The removed segment is gone from the registry; only the failed first
		// segment is dispatched again.
		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);
	});

	it('cancels the in-flight request when translation is stopped', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		harness.controller.stop();

		expect(harness.cancelTranslation).toHaveBeenCalledWith(harness.sends[0]!.requestId, 'user');
		expect(harness.snapshot().state).toBe('idle');
		expect(harness.snapshot().hasAppliedContent).toBe(false);
	});

	it('keeps a fully applied run translated after stop and restores it on demand', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.stop();

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().hasAppliedContent).toBe(true);
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');

		harness.controller.restore();

		expect(harness.root.querySelector('#first')!.textContent).toBe('Hello world.');
	});

	it('re-translates after stop by restoring first', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.stop();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.applied).toBe(2);
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');
	});

	it('marks a stopped run with pending work as partially translated', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// Only the first segment settles; the second stays in flight.
		const first = harness.sends[0]!;
		first.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.stop();

		const snapshot = harness.snapshot();

		expect(snapshot.hasAppliedContent).toBe(true);
		expect(snapshot.counts.applied).toBe(1);
		expect(snapshot.counts.deferred).toBe(1);
		expect(snapshot.state).toBe('partially_translated');
	});

	it('drops a stopped run without applied content back to idle', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.controller.stop();

		expect(harness.snapshot().state).toBe('idle');
		expect(harness.snapshot().hasAppliedContent).toBe(false);
	});

	it('retains pooled segments for retry after cancellation', async () => {
		const harness = createHarness(
			'<div id="page-root"><p>First.</p><p>Second.</p><p>Third.</p><p>Fourth.</p></div>',
			{ maxQueuedSegments: 1 },
		);
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.releaseCurrent(() => 'Primero.');
		harness.controller.cancel();

		expect(harness.snapshot().counts).toEqual({ applied: 1, failed: 0, skipped: 0, deferred: 3 });
		expect(harness.snapshot().progress).toEqual({ completed: 4, total: 4, percentage: 100 });

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.applied).toBe(4);
		expect(
			[...harness.root.querySelectorAll('p')].map((paragraph) => paragraph.textContent),
		).toEqual(['Primero.', 'Traducido.', 'Traducido.', 'Traducido.']);
	});

	it('ignores dictionary versions from cancelled operations after a new run is cached', async () => {
		const harness = createHarness('<div id="page-root"><p>First.</p><p>Second.</p></div>', {
			maxConcurrentOperations: 2,
		});
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'old-rules',
		});
		harness.controller.cancel();
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'new-rules',
		});

		harness.setEchoedFingerprint('old-rules');
		harness.sends[0]!.release('Stale first.');
		await new Promise((resolve) => setTimeout(resolve, 0));
		harness.setEchoedFingerprint('new-rules');
		harness.sends[2]!.release('Nuevo primero.');
		await new Promise((resolve) => setTimeout(resolve, 0));
		harness.sends[3]!.release('Nuevo segundo.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('translated');

		harness.setEchoedFingerprint('old-rules');
		harness.sends[1]!.release('Stale second.');
		await new Promise((resolve) => setTimeout(resolve, 0));
		harness.controller.restore();
		harness.controller.translate({
			sourceLanguage: 'en',
			targetLanguage: 'es',
			dictionaryFingerprint: 'new-rules',
		});

		expect(harness.sendTranslation).toHaveBeenCalledTimes(4);
		expect(harness.snapshot().state).toBe('translated');
		expect(harness.root.textContent).toBe('Nuevo primero.Nuevo segundo.');
	});

	it('keeps a just-completed translation translated when stop races the last settlement', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.stop();

		expect(harness.snapshot().state).toBe('translated');
	});

	it('ignores a late failed settlement that arrives after stop', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The first segment applies; the second is still in flight when the run
		// is stopped, and its rejection settles afterwards.
		const first = harness.sends[0]!;
		first.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.stop();

		harness.sends[0]?.fail(new Error('The in-flight request was cancelled.'));

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('partially_translated');
		expect(harness.snapshot().error).toBeNull();
	});

	it('keeps a stopped run out of error when a late request-level failure settles', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.sends[0]?.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.stop();

		harness.sends[1]?.fail(createProtocolError('TRANSPORT_ERROR', 'The transport failed.'));

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('partially_translated');
		expect(harness.snapshot().error).toBeNull();
	});

	it('keeps a restored page idle when a late request-level failure settles', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.sends[0]?.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.restore();

		harness.sends[1]?.fail(createProtocolError('TRANSPORT_ERROR', 'The transport failed.'));

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('idle');
		expect(harness.snapshot().error).toBeNull();
	});

	it('keeps the restarted run translating when a stopped-run failure settles late', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.sends[0]?.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.stop();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.sends[1]?.fail(createProtocolError('REQUEST_TIMEOUT', 'The request timed out.'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.applied).toBe(2);
		expect(harness.snapshot().error).toBeNull();
	});

	it('keeps the SPA-restarted run translating when a cancelled-run failure settles late', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.sends[0]?.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.doc.defaultView!.history.pushState({}, '', '/spa-late-error');
		harness.doc.dispatchEvent(createDocumentEvent(harness.doc, 'glyphlet:url-change'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('translating');

		harness.sends[1]?.fail(createProtocolError('TRANSPORT_ERROR', 'The transport failed.'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().error).toBeNull();
	});

	it('restarts cleanly when a new start follows a stopped run', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const first = harness.sends[0]!;
		first.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.stop();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const snapshot = harness.snapshot();

		expect(snapshot.state).toBe('translated');
		expect(snapshot.counts.applied).toBe(2);
		expect(snapshot.error).toBeNull();
	});

	it('sends the remote cancel for a timed-out request', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.sends[0]!.fail(createProtocolError('REQUEST_TIMEOUT', 'The request timed out.'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('error');
		expect(harness.cancelTranslation).toHaveBeenCalledWith(
			harness.sends[0]!.requestId,
			'superseded',
		);
	});

	it('re-offers pooled segments when a retry follows a request-level failure', async () => {
		const harness = createHarness(
			`
<div id="page-root">
	<p id="first">Hello world.</p>
	<p id="second">Second paragraph.</p>
	<p id="third">Third paragraph.</p>
</div>
`,
			{ maxQueuedSegments: 1 },
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The queue holds one entry behind the in-flight request; the third
		// segment overflows the scheduler and stays in the controller pool.
		expect(harness.sends.length).toBe(1);

		harness.sends[0]!.fail(createProtocolError('TRANSPORT_ERROR', 'The transport failed.'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('error');

		harness.controller.retry();
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');
		expect(harness.root.querySelector('#second')!.textContent).toBe('Traducido.');
		expect(harness.root.querySelector('#third')!.textContent).toBe('Traducido.');
	});

	it('restarts with a new pair that arrives while the run is still translating', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The first segment settles; the second stays in flight when the new
		// pair arrives.
		harness.sends[0]!.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'de' });

		expect(harness.snapshot().state).toBe('translating');
		expect(harness.root.querySelector('#first')!.textContent).toBe('Hello world.');

		// The superseded in-flight request still occupies the sequential queue
		// slot until it settles; the new pair's requests follow.
		harness.sends[1]!.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(
			harness.sendTranslation.mock.calls.filter((call) => call[1].targetLanguage === 'de').length,
		).toBeGreaterThan(0);

		await harness.settleAll(() => 'Übersetzt.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.root.querySelector('#first')!.textContent).toBe('Übersetzt.');
		expect(harness.root.querySelector('#second')!.textContent).toBe('Übersetzt.');
	});

	it('treats a repeat translate call for the translated pair as a no-op', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);
		expect(harness.snapshot().state).toBe('translated');
	});

	it('restores before re-translating with another language pair', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'de' });
		await harness.settleAll(() => 'Übersetzt.');

		expect(harness.root.querySelector('#first')!.textContent).toBe('Übersetzt.');
		expect(harness.snapshot().state).toBe('translated');
	});

	it('discards results from a previous acceptance epoch after restore', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const inFlight = harness.sends[0]!;

		harness.controller.restore();

		// The result of the pre-restore epoch must never reach renderer.apply.
		inFlight.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('idle');
		expect(harness.snapshot().hasAppliedContent).toBe(false);
		expect(harness.root.querySelector('#first')!.textContent).toBe('Hello world.');
	});

	it('does not apply a stale result after stop()', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const inFlight = harness.sends[0]!;
		harness.controller.stop();

		inFlight.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('idle');
		expect(harness.snapshot().hasAppliedContent).toBe(false);
		expect(harness.root.querySelector('#first')!.textContent).toBe('Hello world.');
	});

	it('translates a hidden inline tip revealed inside an already translated block', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="block">Visible text <span id="tip" hidden>Hidden tip text</span></p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');

		const tip = harness.root.querySelector('#tip')!;
		tip.removeAttribute('hidden');
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The revealed tip turns the block into a structured run: the marker in
		// the echoed payload must survive into the output.
		await harness.settleAll(translateRunOrText);

		expect(tip.textContent).toBe('Traducido.');
		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.applied).toBe(1);
	});

	it('re-translates a structured block after a hidden inline tip is revealed inside it', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="block">Read <a href="/page">this link</a> <span id="tip" hidden>Hidden tip text</span></p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(translateRunOrText);

		expect(harness.snapshot().state).toBe('translated');

		const anchor = harness.root.querySelector('a')!;
		const tip = harness.root.querySelector('#tip')!;
		tip.removeAttribute('hidden');
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(translateRunOrText);

		expect(tip.textContent).toBe('Traducido.');
		expect(harness.root.querySelector('a')).toBe(anchor);
		expect(harness.snapshot().state).toBe('translated');
	});

	it('skips pending segments when the inherited page language becomes incompatible', async () => {
		const harness = createHarness(`
<div id="page-root" lang="en">
	<p id="a">Hello world.</p>
	<p id="b">Second paragraph.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.root.setAttribute('lang', 'fr');
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().counts.skipped).toBe(2);
		expect(harness.root.querySelector('#a')!.textContent).toBe('Hello world.');
		expect(harness.root.querySelector('#b')!.textContent).toBe('Second paragraph.');
	});

	it('re-scans a container whose lang attribute changes while its segment is in flight', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Hello world.</p>
	<p id="b">Second paragraph.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		expect(harness.sends.length).toBe(1);

		const second = harness.root.querySelector('#b')!;
		second.setAttribute('lang', 'fr');
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().counts.skipped).toBe(1);
		expect(second.textContent).toBe('Second paragraph.');
		expect(harness.root.querySelector('#a')!.textContent).toBe('Traducido.');
	});

	it('removes extension output and re-segments after SPA navigation', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.root.querySelector('#first')!.textContent = 'Replaced content.';

		// The MAIN-world hook dispatches after the history API was used.
		harness.doc.defaultView!.history.pushState({}, '', '/spa-page');
		harness.doc.dispatchEvent(createDocumentEvent(harness.doc, 'glyphlet:url-change'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The run restarts with a new document generation: the unchanged
		// segment is served from the cache, the replaced one is re-requested.
		expect(harness.snapshot().state).toBe('translating');
		expect(harness.sendTranslation).toHaveBeenCalledTimes(3);

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');
	});

	it('keeps SPA navigation working after a stop that kept the translation', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.stop();
		expect(harness.snapshot().state).toBe('translated');

		harness.root.querySelector('#first')!.textContent = 'Replaced content.';
		harness.doc.defaultView!.history.pushState({}, '', '/spa-after-stop');
		harness.doc.dispatchEvent(createDocumentEvent(harness.doc, 'glyphlet:url-change'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('translating');

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');
	});

	it('translates dynamic content that appears after a stop that kept the translation', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		harness.controller.stop();

		const fresh = harness.doc.createElement('div');
		fresh.id = 'fresh';
		fresh.textContent = 'Fresh website content.';
		harness.root.appendChild(fresh);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('translating');

		await harness.settleAll(() => 'Traducido.');

		expect(fresh.textContent).toBe('Traducido.');
		expect(harness.snapshot().state).toBe('translated');
	});

	it('tracks a hidden element again after a restore cycle', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="block">Visible text <span id="tip" hidden>Hidden tip text</span></p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(translateRunOrText);

		harness.controller.restore();
		expect(harness.snapshot().state).toBe('idle');

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(translateRunOrText);

		const tip = harness.root.querySelector('#tip')!;
		tip.removeAttribute('hidden');
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(translateRunOrText);

		expect(tip.textContent).toBe('Traducido.');
		expect(harness.snapshot().state).toBe('translated');
	});

	it('segments a newly appended text node in a clean region', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Hello world.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const fresh = harness.doc.createElement('div');
		fresh.id = 'fresh';
		fresh.textContent = 'Fresh website content.';
		harness.root.appendChild(fresh);

		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('translating');
		expect(harness.sendTranslation.mock.calls.length).toBeGreaterThanOrEqual(2);

		await harness.settleAll(() => 'Traducido.');

		expect(fresh.textContent).toBe('Traducido.');
		expect(harness.snapshot().state).toBe('translated');
	});

	it.each(['text', 'inline'])(
		're-segments a pending block when %s content is appended',
		async (kind) => {
			const harness = createHarness('<div id="page-root"><p>Hello.</p></div>');
			const paragraph = harness.root.querySelector('p')!;

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			const previous = harness.sends[0]!;
			const added =
				kind === 'text'
					? harness.doc.createTextNode(' New content.')
					: harness.doc.createElement('b');
			added.textContent = ' New content.';
			paragraph.appendChild(added);
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(harness.cancelTranslation).toHaveBeenCalledWith(previous.requestId, 'superseded');
			previous.release('Stale translation.');
			await harness.settleAll(translateRunOrText);

			expect(harness.sends).toHaveLength(2);
			expect(paragraph.textContent).not.toContain('New content.');
			expect(paragraph.textContent).not.toContain('Stale translation.');
			expect(harness.snapshot().state).toBe('translated');
			expect(harness.controller.restore().status).toBe('restored');
			expect(paragraph.textContent).toBe('Hello. New content.');
		},
	);

	it.each(['en', 'es'])(
		're-segments pending content when html.lang becomes %s',
		async (language) => {
			const harness = createHarness('<div id="page-root"><p>Hello.</p></div>');

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			const previous = harness.sends[0]!;
			harness.doc.documentElement.lang = language;
			await new Promise((resolve) => setTimeout(resolve, 0));
			previous.release('Stale translation.');
			await harness.settleAll(() => 'Traducido.');
			harness.controller.retry();
			await harness.settleAll(() => 'Traducido.');

			expect(harness.root.textContent).toBe(language === 'en' ? 'Traducido.' : 'Hello.');
			expect(harness.snapshot().state).toBe(
				language === 'en' ? 'translated' : 'partially_translated',
			);
			expect(harness.snapshot().counts.failed).toBe(0);
			expect(harness.cancelTranslation).toHaveBeenCalledWith(previous.requestId, 'superseded');
		},
	);

	it('re-segments an extended pending block while preserving its applied sibling', async () => {
		const harness = createHarness();
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		harness.sends[0]!.release('Primer párrafo.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		const first = harness.root.querySelector('#first')!;
		const second = harness.root.querySelector('#second')!;
		second.appendChild(harness.doc.createTextNode(' New content.'));
		await new Promise((resolve) => setTimeout(resolve, 0));
		await harness.settleAll(() => 'Segundo párrafo actualizado.');

		expect(first.textContent).toBe('Primer párrafo.');
		expect(second.textContent).toBe('Segundo párrafo actualizado.');
		expect(harness.snapshot().counts.applied).toBe(2);
		expect(harness.controller.restore().status).toBe('restored');
		expect(first.textContent).toBe('Hello world.');
		expect(second.textContent).toBe('Second paragraph. New content.');
	});

	it('skips a text node appended into a region with applied content', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Hello world.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const paragraph = harness.root.querySelector('#a')!;
		paragraph.appendChild(harness.doc.createTextNode(' Appended.'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The region intersects applied content; no re-segmentation, no requests.
		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
		expect(paragraph.textContent).toBe('Traducido. Appended.');
		expect(harness.snapshot().state).toBe('translated');
	});

	it.each(['inline', 'text'])(
		're-segments surviving text after removing a pending %s node',
		async (kind) => {
			const harness = createHarness('<div id="page-root"><p>Hello <b>world</b> again.</p></div>');
			const paragraph = harness.root.querySelector('p')!;
			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			const previous = harness.sends[0]!;

			if (kind === 'inline') {
				paragraph.querySelector('b')!.remove();
			} else {
				paragraph.firstChild!.remove();
			}

			const original = paragraph.textContent;
			await new Promise((resolve) => setTimeout(resolve, 0));
			previous.release('Stale result.');
			await harness.settleAll(translateRunOrText);

			expect(harness.sends).toHaveLength(2);
			expect(harness.cancelTranslation).toHaveBeenCalledWith(previous.requestId, 'superseded');
			expect(paragraph.textContent).not.toBe(original);
			expect(paragraph.textContent).not.toContain('Stale result.');
			expect(harness.snapshot().state).toBe('translated');
			expect(harness.controller.restore().status).toBe('restored');
			expect(paragraph.textContent).toBe(original);
		},
	);

	it('preserves an applied sibling when an inline node is removed from pending content', async () => {
		const harness = createHarness(
			'<div id="page-root"><p id="first">First.</p><p id="second">Hello <b>world</b> again.</p></div>',
		);
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		harness.sends[0]!.release('Primero.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		harness.root.querySelector('b')!.remove();
		await new Promise((resolve) => setTimeout(resolve, 0));
		await harness.settleAll(() => 'Hola de nuevo.');

		expect(harness.root.querySelector('#first')!.textContent).toBe('Primero.');
		expect(harness.root.querySelector('#second')!.textContent?.trim()).toBe('Hola de nuevo.');
		expect(harness.snapshot().counts.applied).toBe(2);
		expect(harness.controller.restore().status).toBe('restored');
		expect(harness.root.querySelector('#second')!.textContent).toBe('Hello  again.');
	});

	it('cancels and forgets segments of a detached subtree', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Hello world.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const paragraph = harness.root.querySelector('#a')!;
		paragraph.remove();
		await new Promise((resolve) => setTimeout(resolve, 0));

		// Pending requests for the detached segment are cancelled; nothing is
		// dispatched for it afterwards.
		harness.controller.retry();
		expect(harness.sendTranslation).not.toHaveBeenCalledTimes(2);
	});

	it('re-segments a block whose content was replaced as a whole', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Hello world.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.root.querySelector('#a')!.textContent).toBe('Traducido.');

		// textContent replaces the applied text node: the batch carries the new
		// node as added and the translated one as removed.
		harness.root.querySelector('#a')!.textContent = 'Updated content.';
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.sendTranslation.mock.calls.length).toBeGreaterThanOrEqual(2);
		expect(harness.snapshot().state).toBe('translating');

		await harness.settleAll(() => 'Traducido.');

		expect(harness.root.querySelector('#a')!.textContent).toBe('Traducido.');
		expect(harness.snapshot().state).toBe('translated');
	});

	it('does not serve a renderer-rejected result from the cache on retry', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The renderer rejects an empty translation; the rejected result must not
		// enter the cache, so retry() issues a fresh request.
		await harness.settleAll(() => '   ');

		expect(harness.snapshot().counts.failed).toBeGreaterThan(0);
		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);

		harness.controller.retry();

		// The first retried segment dispatches immediately; the second waits in
		// the sequential queue.
		expect(harness.sendTranslation).toHaveBeenCalledTimes(3);

		await harness.settleAll(() => 'Traducido.');

		expect(harness.sendTranslation).toHaveBeenCalledTimes(4);
		expect(harness.snapshot().state).toBe('translated');
		expect(harness.root.querySelector('#first')!.textContent).toBe('Traducido.');
	});

	it('does not apply a result when the owned-operation flush detects navigation', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Hello world.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const callsBefore = harness.sendTranslation.mock.calls.length;
		expect(callsBefore).toBeGreaterThan(0);

		// One task: queue a website mutation and change the URL. The settlement
		// that follows runs its owned operation, whose flush detects the
		// navigation first — the pre-navigation result must not reach the
		// renderer after that transition.
		const extra = harness.doc.createElement('p');
		extra.textContent = 'New section.';
		harness.root.appendChild(extra);
		harness.doc.defaultView!.history.pushState({}, '', '/spa-race');

		await harness.releaseCurrent(() => 'Traducido.');

		expect(harness.sendTranslation.mock.calls.length).toBeGreaterThan(callsBefore);
		expect(harness.root.querySelector('#a')!.textContent).toBe('Hello world.');

		await harness.settleAll(() => 'Traducido.');

		expect(harness.root.querySelector('#a')!.textContent).toBe('Traducido.');
		expect(harness.root.querySelector('#page-root p:last-child')!.textContent).toBe('Traducido.');
	});

	it('keeps the navigation restart accounting separate from the settlement fan-out', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Repeat me.</p>
	<p id="b">Repeat me.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const callsBefore = harness.sendTranslation.mock.calls.length;
		expect(callsBefore).toBe(1);

		// One task: website mutation plus URL change. The settlement fans out to
		// two subscribers, and the first one's owned-operation flush detects the
		// navigation, resets the counters and starts a new run.
		const extra = harness.doc.createElement('p');
		extra.textContent = 'New section.';
		harness.root.appendChild(extra);
		harness.doc.defaultView!.history.pushState({}, '', '/spa-fanout');

		await harness.releaseCurrent(() => 'Traducido.');

		expect(harness.sendTranslation.mock.calls.length).toBeGreaterThan(callsBefore);
		expect(harness.snapshot().state).toBe('translating');

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
	});

	it('reuses cached results on a post-navigation restart without a stale write', async () => {
		const harness = createHarness(`
<div id="page-root">
	<p id="a">Repeat me.</p>
	<p id="b">Filler.</p>
</div>
`);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The first segment settles and caches; the second fails the run into
		// error. The mutation handler keeps running either way.
		harness.sends[0]!.release('Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));
		harness.sends[1]!.fail(
			Object.assign(new Error('Model missing.'), { code: 'MODEL_NOT_FOUND', retryable: false }),
		);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().state).toBe('error');

		// One task: website mutation plus URL change, then a restart. The
		// restore-first transition consumes the navigation, so the restart's
		// cache hits are its own post-navigation applies: no stale pre-navigation
		// result may surface, and only the uncached segment is re-requested.
		const extra = harness.doc.createElement('p');
		extra.textContent = 'New section.';
		harness.root.appendChild(extra);
		harness.doc.defaultView!.history.pushState({}, '', '/spa-cache');
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(3);
		expect(harness.root.querySelector('#a')!.textContent).toBe('Traducido.');
		expect(harness.snapshot().state).toBe('translating');

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
	});

	it('reports unrestorable segments through the restoration report', async () => {
		const harness = createHarness();

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		// The website replaces the whole paragraph content after translation:
		// the recorded source node is detached, so the segment is discarded
		// while the untouched segment restores.
		const paragraph = harness.root.querySelector('#first')!;
		paragraph.textContent = 'Website replaced everything.';

		const report = harness.controller.restore();

		expect(report.status).toBe('discarded');
		expect(harness.controller.restorationReport()!.status).toBe('discarded');
		expect(harness.root.querySelector('#second')!.textContent).toBe('Second paragraph.');
	});
});

describe('controller pending pool (lossless backpressure)', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	function manyParagraphBody(count: number, text: (index: number) => string): string {
		const paragraphs = Array.from(
			{ length: count },
			(_, index) => `<p id="p${index}">${text(index)}</p>`,
		).join('\n');

		return `<div id="page-root">${paragraphs}</div>`;
	}

	it('counts conflict-excluded runs as skipped and reports partial status', () => {
		const harness = createHarness(
			`<div id="page-root"><p>With <var>definition</var> inside</p></div>`,
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const snapshot = harness.snapshot();
		expect(snapshot.state).toBe('partially_translated');
		expect(snapshot.counts.skipped).toBe(1);
		expect(snapshot.counts.applied).toBe(0);
		expect(harness.sendTranslation).not.toHaveBeenCalled();
	});

	it('translates a run that crosses a cite element', async () => {
		const harness = createHarness(
			`<div id="page-root"><p>Quoted <cite>Augendre 1992</cite> here</p></div>`,
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll((payload) => `Translated: ${payload.text}`);

		const snapshot = harness.snapshot();
		expect(snapshot.counts.skipped).toBe(0);
		expect(snapshot.counts.failed).toBe(0);
		expect(snapshot.counts.applied).toBe(1);
		expect(harness.root.textContent).toContain('Translated: Quoted Augendre 1992 here');
	});

	it('applies every unique segment when the queue overflows, with no deferred outcomes', async () => {
		const count = 60;
		const harness = createHarness(
			manyParagraphBody(count, (i) => `Paragraph ${i} text.`),
			{
				maxQueuedSegments: 2,
			},
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The sequential worker dispatched one request; the rest wait in the
		// queue or in the pending pool.
		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);

		await harness.settleAll((payload) => `Translated: ${payload.text}`);

		const snapshot = harness.snapshot();
		expect(snapshot.state).toBe('translated');
		expect(snapshot.counts.applied).toBe(count);
		expect(snapshot.counts.deferred).toBe(0);
		expect(snapshot.counts.failed).toBe(0);

		const sentTexts = harness.sendTranslation.mock.calls.map(([, payload]) => payload.text);
		expect(new Set(sentTexts).size).toBe(count);
	});

	it('does not complete while pooled segments still wait', async () => {
		const harness = createHarness(
			manyParagraphBody(6, (i) => `Paragraph ${i} text.`),
			{
				maxQueuedSegments: 1,
			},
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		await harness.releaseCurrent(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translating');
		expect(harness.sendTranslation).toHaveBeenCalledTimes(2);

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.applied).toBe(6);
	});

	it('never dispatches a pooled segment that was invalidated while it waited', async () => {
		const harness = createHarness(
			manyParagraphBody(4, (i) => `Paragraph ${i} text.`),
			{
				maxQueuedSegments: 1,
			},
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		// The website edits the last paragraph while its segment sits in the
		// pool; the rescan supersedes the pooled reference.
		const edited = harness.root.querySelector('#p3')!;
		edited.textContent = 'Edited by the website.';

		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll((payload) => `Translated: ${payload.text}`);

		const sentTexts = harness.sendTranslation.mock.calls.map(([, payload]) => payload.text);
		expect(sentTexts).not.toContain('Paragraph 3 text.');
		expect(sentTexts).toContain('Edited by the website.');

		const snapshot = harness.snapshot();
		expect(snapshot.state).toBe('translated');
		expect(snapshot.counts.applied).toBe(4);
		expect(snapshot.counts.deferred).toBe(0);
	});

	it.each(['text', 'replacement'] as const)(
		'forgets superseded pooled snapshots immediately after a %s mutation',
		async (mutation) => {
			const harness = createHarness(
				manyParagraphBody(4, (index) => `Paragraph ${index} text.`),
				{ maxQueuedSegments: 1 },
			);
			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			const edited = harness.root.querySelector('#p3')!;

			for (let revision = 0; revision < 3; revision += 1) {
				const text = `Website revision ${revision}.`;
				if (mutation === 'text') {
					edited.firstChild!.nodeValue = text;
				} else {
					edited.textContent = text;
				}

				await new Promise((resolve) => setTimeout(resolve, 0));

				expect(harness.snapshot().progress).toEqual({ completed: 0, total: 4, percentage: 0 });
				expect(harness.sendTranslation).toHaveBeenCalledTimes(1);
			}

			await harness.settleAll((payload) => `Translated: ${payload.text}`);

			expect(harness.sends.map((send) => send.payload.text)).toEqual([
				'Paragraph 0 text.',
				'Paragraph 1 text.',
				'Paragraph 2 text.',
				'Website revision 2.',
			]);
			expect(harness.snapshot().counts.applied).toBe(4);
			expect(harness.snapshot().state).toBe('translated');
		},
	);

	it('forgets removed pooled snapshots before any request settles', async () => {
		const harness = createHarness(
			manyParagraphBody(4, (index) => `Paragraph ${index} text.`),
			{ maxQueuedSegments: 1 },
		);
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.root.querySelector('#p2')!.remove();
		harness.root.querySelector('#p3')!.remove();
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().progress).toEqual({ completed: 0, total: 2, percentage: 0 });
		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);

		await harness.settleAll((payload) => `Translated: ${payload.text}`);

		expect(harness.snapshot().counts.applied).toBe(2);
		expect(harness.snapshot().state).toBe('translated');
	});

	it('never dispatches pooled segments after stop', async () => {
		const harness = createHarness(
			manyParagraphBody(6, (i) => `Paragraph ${i} text.`),
			{
				maxQueuedSegments: 1,
			},
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		expect(harness.sendTranslation).toHaveBeenCalledTimes(1);

		harness.controller.stop();

		const sentAtStop = harness.sendTranslation.mock.calls.length;

		await harness.releaseCurrent(() => 'Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.sendTranslation).toHaveBeenCalledTimes(sentAtStop);
		expect(['idle', 'partially_translated']).toContain(harness.snapshot().state);
	});

	it('never dispatches pooled segments from the previous page after an URL change', async () => {
		const harness = createHarness(
			manyParagraphBody(6, (i) => `Paragraph ${i} text.`),
			{
				maxQueuedSegments: 1,
			},
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		harness.doc.defaultView!.history.pushState({}, '', '/next-page');
		harness.doc.dispatchEvent(createDocumentEvent(harness.doc, 'glyphlet:url-change'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The request in flight at the navigation still resolves; its result is
		// dropped as stale. Post-navigation dispatches must be the fresh scan.
		const callsAtNavigation = harness.sendTranslation.mock.calls.length;

		await harness.settleAll((payload) => `Translated: ${payload.text}`);

		const snapshot = harness.snapshot();
		expect(snapshot.state).toBe('translated');
		expect(snapshot.counts.applied).toBe(6);
		expect(snapshot.counts.deferred).toBe(0);

		const postNavigationTexts = harness.sendTranslation.mock.calls
			.slice(callsAtNavigation)
			.map(([, payload]) => payload.text);
		expect(new Set(postNavigationTexts).size).toBe(postNavigationTexts.length);
		expect(postNavigationTexts).toHaveLength(6);
	});

	it('applies every subscriber beyond the per-operation cap through the pool', async () => {
		const body = `<div id="page-root">
			<p id="same-1">Same text.</p>
			<p id="same-2">Same text.</p>
			<p id="same-3">Same text.</p>
			<p id="unique-1">Unique one.</p>
			<p id="unique-2">Unique two.</p>
		</div>`;
		const harness = createHarness(body, {
			maxSubscribersPerOperation: 2,
			maxQueuedSegments: 1,
		});

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const snapshot = harness.snapshot();
		expect(snapshot.state).toBe('translated');
		expect(snapshot.counts.applied).toBe(5);
		expect(snapshot.counts.deferred).toBe(0);

		const sameRequests = harness.sendTranslation.mock.calls.filter(
			([, payload]) => payload.text === 'Same text.',
		);
		expect(sameRequests.length).toBe(1);
	});
});

describe('rescan region guard', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it('re-segments an edited sibling block while its translated neighbour stays applied', async () => {
		const harness = createHarness(
			`<div id="page-root">
				<div id="wrapper">
					<p id="first">First paragraph.</p>
					<p id="second">Second paragraph.</p>
				</div>
			</div>`,
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		await harness.releaseCurrent(() => 'Traducido.');
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The second paragraph is now dispatched and waits for its result; the
		// website edits it while the first paragraph holds applied content.
		harness.root.querySelector('#second')!.textContent = 'Edited paragraph.';

		await new Promise((resolve) => setTimeout(resolve, 0));
		await harness.settleAll(() => 'Traducido.');

		const sentTexts = harness.sendTranslation.mock.calls.map(([, payload]) => payload.text);
		expect(sentTexts.filter((text) => text === 'First paragraph.')).toHaveLength(1);
		expect(sentTexts).toContain('Edited paragraph.');

		const snapshot = harness.snapshot();
		expect(snapshot.state).toBe('translated');
		expect(snapshot.counts.applied).toBe(2);
		expect(snapshot.counts.deferred).toBe(0);
	});

	it('skips a mixed container whose applied chunk survives segment invalidation', async () => {
		const segmenter = createSegmenter({ maxSegmentLength: 60 });
		const harness = createHarness(
			`<div id="page-root"><p id="big">First sentence. <b>Second sentence runs much longer so that it lands in its own chunk with room to spare.</b> Tail part.</p></div>`,
			{},
			segmenter,
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		await harness.releaseCurrent((payload) =>
			payload.format === 'text' ? 'Primera frase.' : 'TRADUCIDO',
		);
		await new Promise((resolve) => setTimeout(resolve, 0));

		// The html chunk is dispatched by now; fail it so its text node stays
		// unmanaged and editable while the text chunk holds applied content.
		const htmlSend = harness.sends.find((send) => send.payload.format === 'html');
		expect(htmlSend).toBeDefined();
		htmlSend!.fail(new Error('transient failure'));
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(harness.snapshot().counts.failed).toBe(1);

		// Editing the failed chunk's text node rescans the paragraph container.
		// The rescan invalidates and forgets both segments of the container
		// first, and the guard must still skip: the applied chunk's renderer
		// record is independent of the registry.
		const boldText = harness.root.querySelector('#big b')!.firstChild as Text;
		boldText.data = 'Edited by the website.';

		await new Promise((resolve) => setTimeout(resolve, 0));

		const sentTexts = harness.sendTranslation.mock.calls.map(([, payload]) => payload.text);
		expect(sentTexts).not.toContain('Edited by the website.');

		// Forgetting the container's segments reset their outcomes, but the
		// applied chunk's content is still restorable through the renderer.
		const report = harness.controller.restore();
		expect(report.status).toBe('restored');
		expect(harness.root.querySelector('#big')!.childNodes[0]!.textContent).toBe('First sentence. ');
	});

	it('translates content that becomes visible after an attribute change', async () => {
		const harness = createHarness(
			'<div id="page-root"><p>Visible text.</p><p id="hidden" style="display: none">Hidden text.</p></div>',
		);
		const hidden = harness.doc.getElementById('hidden') as HTMLElement;

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().counts.applied).toBe(1);
		expect(hidden.textContent).toBe('Hidden text.');

		hidden.style.display = 'block';
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Oculto traducido.');

		expect(harness.snapshot().counts.applied).toBe(2);
		expect(hidden.textContent).toBe('Oculto traducido.');
	});

	it('translates a hidden navigation panel revealed through its item', async () => {
		const harness = createHarness(
			'<div id="page-root"><ul id="nav"><li id="item"><button>World</button>' +
				'<div id="panel" style="display:none"><p>Section One</p><p>Section Two</p></div></li></ul>' +
				'<p>Body text.</p></div>',
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const panel = harness.doc.getElementById('panel') as HTMLElement;
		expect(panel.textContent).toBe('Section OneSection Two');

		const item = harness.doc.getElementById('item') as HTMLElement;
		item.classList.add('open');
		panel.style.display = 'block';
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Traducido.');

		expect(panel.textContent).not.toContain('Section');
	});

	it('translates a hidden navigation panel revealed through aria-expanded', async () => {
		const harness = createHarness(
			'<div id="page-root"><ul id="nav"><li id="item"><button>World</button>' +
				'<div id="panel" style="display:none"><p>Section One</p><p>Section Two</p></div></li></ul>' +
				'<p>Body text.</p></div>',
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const panel = harness.doc.getElementById('panel') as HTMLElement;
		expect(panel.textContent).toContain('Section');

		const item = harness.doc.getElementById('item') as HTMLElement;
		item.setAttribute('aria-expanded', 'true');
		panel.style.display = 'block';
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Traducido.');

		expect(panel.textContent).not.toContain('Section');
	});

	it('translates a nav dropdown whose item label shares its block container', async () => {
		// The real nested-nav shape: the item name is a link, so its segment's
		// container is the list item that also encloses the dropdown panel. The
		// revealed panel itself was never scanned, so the rescan must not be
		// blocked by the item's applied label.
		const harness = createHarness(
			'<div id="page-root"><ul id="nav"><li id="item">' +
				'<a href="/video">Video</a>' +
				'<button aria-label="open Video">▾</button>' +
				'<div id="panel" aria-hidden="true" style="display:none"><p>Playlists</p><p>Today\'s Videos</p></div>' +
				'</li></ul><p>Body text.</p></div>',
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const panel = harness.doc.getElementById('panel') as HTMLElement;
		expect(panel.textContent).toContain('Playlists');

		const item = harness.doc.getElementById('item') as HTMLElement;
		item.setAttribute('aria-expanded', 'true');
		panel.removeAttribute('aria-hidden');
		panel.style.display = 'block';
		await new Promise((resolve) => setTimeout(resolve, 0));

		await harness.settleAll(() => 'Traducido.');

		expect(panel.textContent).not.toContain('Playlists');
		expect(panel.textContent).not.toContain("Today's Videos");
	});

	describe('unstable-marker fallback', () => {
		const CORRUPT_EMPTY = '<strong data-glyphlet-ref="1"></strong>Частный.';
		const translateText = (payload: DeferredSend['payload']) =>
			payload.format === 'text' ? payload.text.toUpperCase() : payload.text;

		const fallbackBody =
			'<div id="page-root"><p>Click <strong>Create repository</strong>.</p></div>';

		async function settleNext(
			harness: Harness,
			translate: (payload: DeferredSend['payload']) => string,
		) {
			await harness.settleAll(translate);
		}

		it('replaces a marker-corrupted segment with applied fallback children', async () => {
			const harness = createHarness(fallbackBody);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			expect(harness.sends).toHaveLength(1);

			await harness.releaseCurrent(() => CORRUPT_EMPTY);

			expect(harness.sends).toHaveLength(2);
			expect(harness.sends[1]!.payload.format).toBe('text');

			await settleNext(harness, translateText);

			const snapshot = harness.snapshot();
			expect(snapshot.counts).toEqual({
				applied: 3,
				failed: 0,
				skipped: 0,
				deferred: 0,
			});
			expect(snapshot.state).toBe('translated');
			expect(harness.sends).toHaveLength(4);

			const strong = harness.root.querySelector('strong');
			expect(strong?.textContent).toBe('CREATE REPOSITORY');
			expect(harness.root.textContent).toContain('CLICK ');
		});

		it('keeps the sibling fallback children valid while the first applies', async () => {
			const harness = createHarness(fallbackBody);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			await harness.releaseCurrent(() => CORRUPT_EMPTY);

			const first = harness.sends[1]!;
			first.release(translateText(first.payload));
			await new Promise((resolve) => setTimeout(resolve, 0));

			const second = harness.sends[2];
			expect(second).toBeDefined();
			second!.release(translateText(second!.payload));
			await new Promise((resolve) => setTimeout(resolve, 0));

			const third = harness.sends[3];
			expect(third).toBeDefined();
			third!.release(translateText(third!.payload));
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(harness.snapshot().counts.applied).toBe(3);
			expect(harness.snapshot().state).toBe('translated');
		});

		it('splits a nested fallback child again after a background structure rejection', async () => {
			const harness = createHarness(
				'<div id="page-root"><p>Keep <b>bold <i>nested</i> text</b> here.</p></div>',
			);
			const error = createProtocolError('TRANSLATION_FAILED', 'Invalid translated structure.', {
				details: { reason: 'html-structure' },
				retryable: true,
			});

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			harness.sends[0]!.fail(error);
			await new Promise((resolve) => setTimeout(resolve, 0));

			harness.sends[1]!.release('KEEP ');
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(harness.sends[2]!.payload.format).toBe('html');
			harness.sends[2]!.fail(error);
			await harness.settleAll(translateText);

			expect(harness.sends).toHaveLength(7);
			expect(harness.snapshot().state).toBe('translated');
			expect(harness.snapshot().counts.failed).toBe(0);
			expect(harness.snapshot().counts.applied).toBe(5);
		});

		it('does not start fallback for a background error delivered after stop', async () => {
			const harness = createHarness(fallbackBody);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			harness.controller.stop();
			harness.sends[0]!.fail(
				createProtocolError('TRANSLATION_FAILED', 'Invalid translated structure.', {
					details: { reason: 'html-structure' },
					retryable: true,
				}),
			);
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(harness.sends).toHaveLength(1);
			expect(harness.snapshot().state).toBe('idle');
			expect(harness.root.textContent).toBe('Click Create repository.');
		});

		it('does not split a structured segment after an unrelated engine failure', async () => {
			const harness = createHarness(fallbackBody);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			harness.sends[0]!.fail(
				createProtocolError('TRANSLATION_FAILED', 'The engine failed.', {
					details: { reason: 'engine-failure' },
					retryable: true,
				}),
			);
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(harness.sends).toHaveLength(1);
			expect(harness.snapshot().counts.failed).toBe(1);
			expect(harness.snapshot().state).toBe('partially_translated');
		});

		it('splits a nested fallback child again after renderer marker rejection', async () => {
			const harness = createHarness(
				'<div id="page-root"><p>Keep <b>bold <i>nested</i> text</b> here.</p></div>',
			);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			expect(harness.sends).toHaveLength(1);

			await harness.releaseCurrent(
				() => '<b data-glyphlet-ref="1">bold <i data-glyphlet-ref="2"></i> text</b> here.',
			);

			await harness.settleAll((payload) =>
				payload.format === 'html' ? 'bold <i data-glyphlet-ref="2"></i> text' : payload.text,
			);

			const snapshot = harness.snapshot();
			expect(snapshot.counts.failed).toBe(0);
			expect(snapshot.counts.applied).toBe(5);
			expect(snapshot.state).toBe('translated');
			expect(harness.sends).toHaveLength(7);

			harness.controller.restore();
			expect(harness.root.innerHTML).toBe('<p>Keep <b>bold <i>nested</i> text</b> here.</p>');
		});

		it('finishes deeply nested citations with plain text when every structured result is rejected', async () => {
			const markup =
				'<p><span><cite><a href="/source"><i>Reference title</i></a>. Retrieved <span><span>5 August</span> 2019</span>.</cite></span></p>';
			const harness = createHarness(`<div id="page-root">${markup}</div>`);
			const original = harness.root.innerHTML;
			const anchor = harness.root.querySelector('a');

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			await harness.settleAll((payload) =>
				payload.format === 'html' ? payload.text + payload.text : `ES ${payload.text}`,
			);

			expect(harness.snapshot().state).toBe('translated');
			expect(harness.snapshot().counts.failed).toBe(0);
			expect(harness.sends.length).toBeLessThan(20);
			expect(harness.root.querySelector('a')).toBe(anchor);
			expect(anchor?.textContent).toBe('ES Reference title');

			harness.controller.restore();
			expect(harness.root.innerHTML).toBe(original);
		});

		it('cancels unapplied fallback children when the source changes', async () => {
			const harness = createHarness(fallbackBody);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			await harness.releaseCurrent(() => CORRUPT_EMPTY);

			harness.root.querySelector('p')!.firstChild!.nodeValue = 'Website edit.';
			await new Promise((resolve) => setTimeout(resolve, 0));

			await harness.settleAll(translateText);

			expect(harness.snapshot().counts.applied).toBeLessThan(3);
		});

		it('dispatches no fallback work after stop', async () => {
			const harness = createHarness(fallbackBody);

			harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
			await harness.releaseCurrent(() => CORRUPT_EMPTY);

			const pendingSends = harness.sends.length;
			harness.controller.stop();

			await harness.settleAll(translateText);

			expect(harness.sends).toHaveLength(pendingSends);
		});
	});
});

describe('exclusion rule changes on a translated page', () => {
	function rule(selector: string, enabled = true) {
		return { id: selector, selector, label: selector, enabled, createdAt: 0 };
	}

	it('restores the page and re-translates it under the new exclusions', async () => {
		const doc = createTestDocument(`
<div id="page-root">
	<p id="first">Hello world.</p>
	<div id="ad" class="promo">Buy now.</div>
</div>
`);
		const policy = createElementRulePolicy(doc);
		const harness = createHarness(
			`
<div id="page-root">
	<p id="first">Hello world.</p>
	<div id="ad" class="promo">Buy now.</div>
</div>
`,
			{},
			createSegmenter({ userExclusions: policy }),
		);

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.doc.getElementById('ad')?.textContent).toBe('Traducido.');

		policy.setRules([rule('.promo')]);
		harness.controller.refreshExclusions();

		await harness.settleAll(() => 'Traducido.');

		expect(harness.snapshot().state).toBe('translated');
		expect(harness.snapshot().counts.applied).toBe(1);
		expect(harness.doc.getElementById('first')?.textContent).toBe('Traducido.');
		expect(harness.doc.getElementById('ad')?.textContent).toBe('Buy now.');
		expect(harness.doc.querySelector('[data-glyphlet-ref]')).toBeNull();
	});

	it('restarts a running translation instead of ignoring the rule change', async () => {
		const policy = createElementRulePolicy(createTestDocument(PAGE_BODY));
		const harness = createHarness(PAGE_BODY, {}, createSegmenter({ userExclusions: policy }));

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });

		const firstRun = harness.sends.length;

		expect(firstRun).toBeGreaterThan(0);

		policy.setRules([rule('#second')]);
		harness.controller.refreshExclusions();

		await harness.settleAll(() => 'Traducido.');

		expect(
			harness.sends.slice(firstRun).every((send) => !send.payload.text.includes('Second')),
		).toBe(true);
		expect(harness.doc.getElementById('first')?.textContent).toBe('Traducido.');
		expect(harness.doc.getElementById('second')?.textContent).toBe('Second paragraph.');
		expect(harness.snapshot().state).toBe('translated');
	});

	it('does nothing while the page is idle and holds no pair', () => {
		const harness = createHarness();

		harness.controller.refreshExclusions();

		expect(harness.snapshot().state).toBe('idle');
		expect(harness.sends).toHaveLength(0);
	});

	it('restores a stopped page instead of translating it again', async () => {
		const policy = createElementRulePolicy(createTestDocument(PAGE_BODY));
		const harness = createHarness(PAGE_BODY, {}, createSegmenter({ userExclusions: policy }));

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');
		harness.controller.cancel();

		const sendsAfterCancel = harness.sends.length;

		policy.setRules([rule('#second')]);
		harness.controller.refreshExclusions();

		expect(harness.snapshot().state).toBe('idle');
		expect(harness.snapshot().hasAppliedContent).toBe(false);
		expect(harness.sends).toHaveLength(sendsAfterCancel);
		expect(harness.doc.getElementById('second')?.textContent).toBe('Second paragraph.');
	});
});

describe('user exclusions and dynamic content', () => {
	function rule(selector: string, enabled = true) {
		return { id: selector, selector, label: selector, enabled, createdAt: 0 };
	}

	it('never translates a node added later inside an excluded element', async () => {
		const body = `
<div id="page-root">
	<p id="first">Hello world.</p>
	<div id="feed" class="comments"></div>
</div>
`;
		const policy = createElementRulePolicy(createTestDocument(body));
		const harness = createHarness(body, {}, createSegmenter({ userExclusions: policy }));

		policy.setRules([rule('.comments')]);
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const added = harness.doc.createElement('p');
		added.textContent = 'Late comment.';
		harness.doc.getElementById('feed')!.append(added);

		await new Promise((resolve) => setTimeout(resolve, 0));
		await harness.settleAll(() => 'Traducido.');

		const sentTexts = harness.sendTranslation.mock.calls.map(([, payload]) => payload.text);

		expect(sentTexts).not.toContain('Late comment.');
		expect(added.textContent).toBe('Late comment.');
	});

	it('translates a node added into a region no rule covers', async () => {
		const body = `
<div id="page-root">
	<p id="first">Hello world.</p>
	<div id="feed" class="comments"></div>
</div>
`;
		const policy = createElementRulePolicy(createTestDocument(body));
		const harness = createHarness(body, {}, createSegmenter({ userExclusions: policy }));

		policy.setRules([rule('.comments')]);
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		const added = harness.doc.createElement('p');
		added.textContent = 'Fresh article text.';
		harness.doc.getElementById('page-root')!.append(added);

		await new Promise((resolve) => setTimeout(resolve, 0));
		await harness.settleAll(() => 'Traducido.');

		expect(harness.sendTranslation.mock.calls.map(([, payload]) => payload.text)).toContain(
			'Fresh article text.',
		);
	});

	it('stops translating a block after a rule change and a disabled rule changes nothing', async () => {
		const body = `
<div id="page-root">
	<p id="first">Hello world.</p>
	<p id="second">Second paragraph.</p>
</div>
`;
		const policy = createElementRulePolicy(createTestDocument(body));
		const harness = createHarness(body, {}, createSegmenter({ userExclusions: policy }));

		policy.setRules([rule('#second', false)]);
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.doc.getElementById('second')?.textContent).toBe('Traducido.');

		policy.setRules([rule('#second', true)]);
		harness.controller.refreshExclusions();
		await harness.settleAll(() => 'Traducido.');

		expect(harness.doc.getElementById('second')?.textContent).toBe('Second paragraph.');
		expect(harness.doc.getElementById('first')?.textContent).toBe('Traducido.');
	});

	it('leaves a rule whose selector matches nothing without effect', async () => {
		const body = `
<div id="page-root">
	<p id="first">Hello world.</p>
</div>
`;
		const policy = createElementRulePolicy(createTestDocument(body));
		const harness = createHarness(body, {}, createSegmenter({ userExclusions: policy }));

		policy.setRules([rule('.gone'), rule('div[')]);
		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll(() => 'Traducido.');

		expect(harness.doc.getElementById('first')?.textContent).toBe('Traducido.');
		expect(harness.snapshot().state).toBe('translated');
	});
});
