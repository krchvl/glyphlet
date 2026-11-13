import type { ContentController } from '@/content/content-controller';
import type { PageStateSnapshot } from '@/shared/messaging';
import type { RestorationReport } from '../renderer/restoration';
import { createSegmentRenderer } from '../renderer/renderer';
import { createSegmenter } from '../segmenter';
import { createSegmentRegistry } from '../segment-registry';

import { createOutputCache } from './output-cache';
import { createPageTranslationController } from './page-translation-controller';
import type {
	PageTranslationController,
	PageTranslationSnapshot,
} from './page-translation-controller';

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

	registration.registerHandler('translation.resolveSource', () => ({
		sourceLanguage: detectSourceLanguage(),
	}));
	registration.registerHandler('translation.startPage', (payload) => ({
		state: startPageTranslation(controller, payload.sourceLanguage, payload.targetLanguage),
	}));
	registration.registerHandler('translation.stateQuery', () => ({
		state: serializeSnapshot(controller.snapshot()),
	}));
	registration.registerHandler('translation.stopPage', () => {
		controller.stop();

		return { stopped: true };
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

// Page-declared language metadata as the minimal source auto-detection: a full
// content-based LanguageDetector is a separate task.
function detectSourceLanguage(): string | null {
	const declared = document.documentElement.lang;

	if (!declared) {
		return null;
	}

	const primary = declared.split('-')[0]?.toLowerCase();

	return primary === undefined || primary === '' ? null : primary;
}

function startPageTranslation(
	controller: PageTranslationController,
	sourceLanguage: string,
	targetLanguage: string,
): PageStateSnapshot {
	const current = controller.snapshot();

	// The error state with the same pair is a retry of the failed work; a new
	// pair restarts over the old translation (translate() restores first).
	if (current.state === 'error' && isSamePair(current, sourceLanguage, targetLanguage)) {
		controller.retry();
	} else {
		controller.translate({ sourceLanguage, targetLanguage });
	}

	return serializeSnapshot(controller.snapshot());
}

function isSamePair(
	snapshot: PageTranslationSnapshot,
	sourceLanguage: string,
	targetLanguage: string,
): boolean {
	return (
		snapshot.sourceLanguage !== null &&
		snapshot.targetLanguage !== null &&
		snapshot.sourceLanguage.toLowerCase() === sourceLanguage.toLowerCase() &&
		snapshot.targetLanguage.toLowerCase() === targetLanguage.toLowerCase()
	);
}

function serializeSnapshot(snapshot: PageTranslationSnapshot): PageStateSnapshot {
	return {
		state: snapshot.state,
		sourceLanguage: snapshot.sourceLanguage,
		targetLanguage: snapshot.targetLanguage,
		counts: { ...snapshot.counts },
		hasAppliedContent: snapshot.hasAppliedContent,
		hasRestorationConflicts: snapshot.hasRestorationConflicts,
		error: snapshot.error,
	};
}

function mapRestoreResult(report: RestorationReport): boolean {
	return report.status === 'restored' || report.status === 'not-applied';
}
