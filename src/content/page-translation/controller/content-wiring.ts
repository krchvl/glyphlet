import type { ContentController } from '@/content/content-controller';
import { createProtocolError } from '@/shared/messaging/protocol';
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

export type PageTranslationRuntime = {
	start: (
		sourceLanguage: string,
		targetLanguage: string,
		dictionaryFingerprint?: string,
	) => PageStateSnapshot;
	stop: () => void;
	restore: () => {
		restored: boolean;
		report: RestorationReport;
		snapshot: PageStateSnapshot;
	};
	snapshot: () => PageStateSnapshot;
	dispose: () => void;
};

export function createPageTranslationRuntime(
	registration: TranslationRegistration,
	send: TranslationSend,
	sessionId: string,
): PageTranslationRuntime {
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
		schedulerOptions: { maxConcurrentOperations: 2 },
	});

	const runtime: PageTranslationRuntime = {
		start: (sourceLanguage, targetLanguage, dictionaryFingerprint) =>
			startPageTranslation(controller, sourceLanguage, targetLanguage, dictionaryFingerprint),
		stop: () => controller.stop(),
		restore: () => {
			const report = controller.restore();

			return {
				restored: mapRestoreResult(report),
				report,
				snapshot: serializeSnapshot(controller.snapshot()),
			};
		},
		snapshot: () => serializeSnapshot(controller.snapshot()),
		dispose: () => controller.dispose(),
	};

	registration.registerHandler('translation.resolveSource', () => ({
		sourceLanguage: detectSourceLanguage(),
	}));
	registration.registerHandler('translation.startPage', (payload) => {
		assertDocumentSession(payload.sessionId, sessionId);

		return {
			state: runtime.start(
				payload.sourceLanguage,
				payload.targetLanguage,
				payload.dictionaryFingerprint,
			),
		};
	});
	registration.registerHandler('translation.stateQuery', (payload) => {
		assertDocumentSession(payload.sessionId, sessionId);

		return { state: runtime.snapshot() };
	});
	registration.registerHandler('translation.stopPage', (payload) => {
		assertDocumentSession(payload.sessionId, sessionId);
		runtime.stop();

		return { stopped: true };
	});
	registration.registerHandler('translation.restore', (payload) => {
		assertDocumentSession(payload.sessionId, sessionId);

		return { restored: runtime.restore().restored };
	});

	return runtime;
}

function assertDocumentSession(
	requestSessionId: string | undefined,
	currentSessionId: string,
): void {
	if (requestSessionId !== undefined && requestSessionId !== currentSessionId) {
		throw createProtocolError(
			'STALE_DOCUMENT_SESSION',
			'The request belongs to a different document session.',
			{ retryable: false },
		);
	}
}

// Page-declared language metadata as the minimal source auto-detection: the
// raw tag is returned so script and region information survive, and the
// background resolves it against the catalog. A full content-based
// LanguageDetector is a separate task.
function detectSourceLanguage(): string | null {
	return document.documentElement.lang || null;
}

function startPageTranslation(
	controller: PageTranslationController,
	sourceLanguage: string,
	targetLanguage: string,
	dictionaryFingerprint: string | undefined,
): PageStateSnapshot {
	const current = controller.snapshot();

	// The error state with the same pair is a retry of the failed work; a new pair restarts over the
	// old translation (translate() restores first). A retry keeps the version the run started with:
	// the work it re-offers was produced against that one.
	if (current.state === 'error' && isSamePair(current, sourceLanguage, targetLanguage)) {
		controller.retry();
	} else {
		controller.translate({ sourceLanguage, targetLanguage, dictionaryFingerprint });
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
		...(snapshot.progress === null ? {} : { progress: snapshot.progress }),
		hasAppliedContent: snapshot.hasAppliedContent,
		hasRestorationConflicts: snapshot.hasRestorationConflicts,
		error: snapshot.error,
	};
}

function mapRestoreResult(report: RestorationReport): boolean {
	return report.status === 'restored' || report.status === 'not-applied';
}
