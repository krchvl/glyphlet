import type { ContentController } from '@/content/content-controller';
import type { RestorationReport } from '../renderer/restoration';
import { createSegmentRenderer } from '../renderer/renderer';
import { createSegmenter } from '../segmenter';
import { createSegmentRegistry } from '../segment-registry';

import { createOutputCache } from './output-cache';
import { createPageTranslationController } from './page-translation-controller';
import type { PageTranslationController } from './page-translation-controller';

// Registration happens while the ContentController is starting, before sends
// are allowed (content.md §2): the handler surface is narrowed, and the send
// surface is supplied separately for the requests made after start().
type TranslationRegistration = Pick<ContentController, 'registerHandler'>;
type TranslationSend = ContentController['send'];

export function createPageTranslationRuntime(
	registration: TranslationRegistration,
	send: TranslationSend,
): PageTranslationController {
	const view = window;
	const renderer = createSegmentRenderer(
		view as unknown as Parameters<typeof createSegmentRenderer>[0],
	);
	const outputCache = createOutputCache();

	const controller = createPageTranslationController({
		root: document.body ?? document.documentElement,
		view,
		MutationObserver,
		segmenter: createSegmenter(),
		registry: createSegmentRegistry(),
		renderer,
		outputCache,
		sendTranslation: (requestId, payload) => send('translation.start', payload, { requestId }),
		cancelTranslation: async (targetRequestId, reason) => {
			await send('translation.cancel', { targetRequestId, reason }).catch(() => undefined);
		},
	});

	registration.registerHandler('translation.restore', () => ({
		restored: mapRestoreResult(controller.restore()),
	}));

	// The runtime does not destroy on every pagehide: the event also fires when
	// a page enters the back-forward cache and the same context resumes after
	// pageshow (content.md §2). Only a real unload tears the controller down.
	window.addEventListener('pagehide', (event) => {
		if (!event.persisted) {
			controller.dispose();
		}
	});

	return controller;
}

// page-translation.md §10.4: a partially restored page is not fully restored,
// and translated content left as unmanaged is not original — both answer false.
function mapRestoreResult(report: RestorationReport): boolean {
	return report.status === 'restored' || report.status === 'not-applied';
}
