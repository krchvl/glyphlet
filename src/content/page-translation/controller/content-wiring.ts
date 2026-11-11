import type { ContentController } from '@/content/content-controller';
import type { RestorationReport } from '../renderer/restoration';
import { createSegmentRenderer } from '../renderer/renderer';
import { createSegmenter } from '../segmenter';
import { createSegmentRegistry } from '../segment-registry';

import { createOutputCache } from './output-cache';
import { createPageTranslationController } from './page-translation-controller';
import type { PageTranslationController } from './page-translation-controller';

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
	window.addEventListener('pagehide', (event) => {
		if (!event.persisted) {
			controller.dispose();
		}
	});

	return controller;
}
function mapRestoreResult(report: RestorationReport): boolean {
	return report.status === 'restored' || report.status === 'not-applied';
}
