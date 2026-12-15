// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranslationCancelReason, TranslationResult } from '@/shared/messaging';

import { createSegmenter } from '../segmenter';
import { createSegmentRegistry } from '../segment-registry';
import { createSegmentRenderer } from '../renderer/renderer';
import { createRendererTestView } from '../renderer/testing';
import { createTestDocument } from '../testing';
import { createOutputCache } from './output-cache';
import { createPageTranslationController } from './page-translation-controller';
import type { PageTranslationSnapshot } from './page-translation-controller';
import type { SchedulerOptions } from './translation-scheduler';

// Reproduces the Wikipedia reference-list structure: every `li` keeps a
// backlink (span > a > span) and a reference-text span whose content sits
// inside a `cite` element. `cite` is on the serializer allowlist, so these runs
// are dispatched and rebuilt by element identity. Long unique body paragraphs
// force multi-chunk segmentation and pending-pool overflow.
function citationBody(liCount: number): string {
	const items = Array.from({ length: liCount }, (_, index) => {
		const citation = `Unique citation text for reference ${index} `.repeat(12).trim();
		return (
			`<li id="cite-note-${index}">` +
			`<span class="mw-cite-backlink"><a href="#cite_ref-${index}">` +
			`<span class="cite-accessibility-label">Jump up to: </span>↑</a></span> ` +
			`<span class="reference-text"><cite class="citation">` +
			`<a class="external text" href="/source-${index}">${citation}</a>. ` +
			`<i>Journal ${index}</i>.</cite></span></li>`
		);
	}).join('\n');

	const bodyParagraph = (index: number) => {
		const sentences = `Body paragraph ${index} carries a unique sentence fragment. `;
		return `<p id="body-${index}">${sentences.repeat(60).trim()}</p>`;
	};

	return `<div id="page-root"><ol id="references">${items}</ol>${bodyParagraph(1)}${bodyParagraph(2)}</div>`;
}

// Echoes an html payload back with every marked inline element's content
// translated, so validation sees the same markers the segment was built with.
function translatePayload(payload: DeferredSend['payload']): string {
	if (payload.format !== 'html') {
		return `Traducido: ${payload.text.slice(0, 30)}`;
	}

	return payload.text.replace(
		/(<[a-z]+ data-glyphlet-ref="\d+">)[^<]*(<\/[a-z]+>)/g,
		(_match, open: string, close: string) => `${open}Traducido.${close}`,
	);
}

type DeferredSend = {
	requestId: string;
	payload: { segmentId: string; format: string; generation: number; text: string };
	released: boolean;
	release: (text: string) => void;
	fail: (error: unknown) => void;
};

function createCitationHarness(liCount: number, schedulerOptions: SchedulerOptions = {}) {
	const doc = createTestDocument(citationBody(liCount));
	const view = createRendererTestView(doc) as unknown as Window;
	const root = doc.getElementById('page-root')!;

	const sends: DeferredSend[] = [];
	const sendTranslation = vi.fn(
		(requestId: string, payload: DeferredSend['payload']) =>
			new Promise<TranslationResult>((resolve, reject) => {
				sends.push({
					requestId,
					payload,
					released: false,
					release: (text) =>
						resolve({
							translatedText: text,
							sourceLanguage: 'en',
							targetLanguage: 'es',
							route: { languages: ['en', 'es'], modelIds: ['en-es'] },
						}),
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
		segmenter: createSegmenter(),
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

	async function settleAll(): Promise<void> {
		for (let round = 0; round < 100; round += 1) {
			const pending = sends.filter((send) => !send.released);
			if (pending.length === 0) {
				break;
			}

			for (const send of pending) {
				send.released = true;
				send.release(translatePayload(send.payload));
			}

			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	}

	return {
		controller,
		doc,
		root,
		sends,
		sendTranslation,
		settleAll,
		snapshot: (): PageTranslationSnapshot => controller.snapshot(),
	};
}

describe('citation page regression (Wikipedia reference list)', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it('loses no segment to the scheduler and rejects nothing at the renderer', async () => {
		const liCount = 8;
		const harness = createCitationHarness(liCount, { maxQueuedSegments: 2 });

		harness.controller.translate({ sourceLanguage: 'en', targetLanguage: 'es' });
		await harness.settleAll();

		const snapshot = harness.snapshot();

		// Cite content is serializable, so reference-list runs are dispatched
		// instead of being excluded at discovery. Nothing is dropped by
		// backpressure and nothing reaches the renderer to be rejected.
		expect(snapshot.counts.skipped).toBe(0);
		expect(snapshot.counts.deferred).toBe(0);
		expect(snapshot.counts.failed).toBe(0);
		expect(snapshot.state).toBe('translated');

		const sent = harness.sendTranslation.mock.calls.map(([, payload]) => payload);
		const citationSegments = sent.filter(
			(payload) => payload.format === 'html' && payload.text.includes('Unique citation text'),
		);

		// Every reference entry travels as one structured segment.
		expect(citationSegments).toHaveLength(liCount);

		// The long body paragraphs are chunked; every chunk is dispatched
		// exactly once through the pending pool.
		const bodyChunks = sent
			.filter((payload) => payload.text.startsWith('Body paragraph'))
			.map((payload) => payload.text);
		expect(new Set(bodyChunks).size).toBe(bodyChunks.length);
		expect(bodyChunks.length).toBeLessThan(snapshot.counts.applied);

		// The rebuilt entries keep their own anchor nodes: the link identity and
		// its href survive, while the citation text is replaced.
		const anchors = [...harness.root.querySelectorAll('#references cite a')];

		expect(anchors).toHaveLength(liCount);
		expect(anchors.every((anchor) => anchor.getAttribute('href')?.startsWith('/source-'))).toBe(
			true,
		);
		expect(anchors.every((anchor) => anchor.textContent === 'Traducido.')).toBe(true);
	});
});
