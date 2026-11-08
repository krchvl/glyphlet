import type { WindowLike } from 'dompurify';

import { createSegmenter } from '../segmenter';
import type { TranslationSegment } from '../segmenter';
import { createTestDocument } from '../testing';

export function createRendererTestView(doc: Document): WindowLike {
	return doc.defaultView as unknown as WindowLike;
}

export type RendererSegmentFixture = {
	doc: Document;
	view: WindowLike;
	segment: TranslationSegment;
};

export function createSegmentFixture(
	containerHtml: string,
	maxSegmentLength?: number,
): RendererSegmentFixture {
	const doc = createTestDocument(`<div id="renderer-root">${containerHtml}</div>`);
	const root = doc.getElementById('renderer-root');

	if (!root) {
		throw new Error('Renderer test root is missing.');
	}

	const segmenter = createSegmenter(maxSegmentLength === undefined ? {} : { maxSegmentLength });
	const segments = segmenter.segmentRoot(root);

	if (segments.length !== 1) {
		throw new Error(`Expected exactly one segment, received ${segments.length}.`);
	}

	return { doc, view: createRendererTestView(doc), segment: segments[0] as TranslationSegment };
}
