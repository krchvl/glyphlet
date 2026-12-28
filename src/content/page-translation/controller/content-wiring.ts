import type { ContentController } from '@/content/content-controller';
import { createElementPickerRuntime } from '@/content/element-rules/picker/picker-runtime';
import type { ElementPickerRuntime } from '@/content/element-rules/picker/picker-runtime';
import { createElementRulePolicy } from '@/content/element-rules/policy';
import { createProtocolError } from '@/shared/messaging/protocol';
import type { PageStateSnapshot } from '@/shared/messaging';
import type { InterfaceLanguagePreference } from '@/shared/i18n/types';
import {
	ELEMENT_RULES_STORAGE_KEY,
	createElementRuleStore,
	parseSiteElementRules,
} from '@/shared/site-element-rules';
import type { ElementRule } from '@/shared/site-element-rules';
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
	cancel: () => void;
	guardCommand: (sessionId?: string, translationGeneration?: number) => void;
	restore: () => {
		restored: boolean;
		report: RestorationReport;
		snapshot: PageStateSnapshot;
	};
	snapshot: () => PageStateSnapshot;
	// Replaces the per-site exclusion rules of this document. A change that
	// alters which elements are excluded re-runs the applied translation.
	setElementRules: (rules: readonly ElementRule[]) => void;
	picker: ElementPickerRuntime;
	dispose: () => void;
};

export type PageTranslationEnvironment = {
	view: Window;
	document: Document;
	MutationObserver: typeof MutationObserver;
	// The rules of the document's own origin. A child document is a different
	// origin often enough that it never inherits the top frame's rules.
	readElementRules?: () => Promise<readonly ElementRule[]>;
	subscribeElementRules?: (listener: (rules: readonly ElementRule[]) => void) => () => void;
	readThemePreference?: () => Promise<string>;
	readInterfaceLanguagePreference?: () => Promise<InterfaceLanguagePreference>;
};

export function readOriginElementRules(origin: string): Promise<readonly ElementRule[]> {
	return createElementRuleStore().readOrigin(origin);
}

export function subscribeOriginElementRules(
	origin: string,
	listener: (rules: readonly ElementRule[]) => void,
): () => void {
	const onChanged = (changes: Record<string, unknown>) => {
		if (!(ELEMENT_RULES_STORAGE_KEY in changes)) {
			return;
		}

		const change = changes[ELEMENT_RULES_STORAGE_KEY];
		const stored =
			typeof change === 'object' && change !== null && 'newValue' in change
				? change.newValue
				: undefined;
		const sites = parseSiteElementRules(stored);

		listener(sites[origin] ?? []);
	};

	browser.storage.local.onChanged.addListener(onChanged);

	return () => browser.storage.local.onChanged.removeListener(onChanged);
}

export function createPageTranslationRuntime(
	registration: TranslationRegistration,
	send: TranslationSend,
	sessionId: string,
	environment: PageTranslationEnvironment = {
		view: window,
		document,
		MutationObserver,
		readElementRules: () => readOriginElementRules(location.origin),
		subscribeElementRules: (listener) => subscribeOriginElementRules(location.origin, listener),
	},
): PageTranslationRuntime {
	const { view, document, MutationObserver } = environment;
	const readElementRules =
		environment.readElementRules ?? (() => readOriginElementRules(location.origin));
	const subscribeElementRules =
		environment.subscribeElementRules ??
		((listener) => subscribeOriginElementRules(location.origin, listener));
	const renderer = createSegmentRenderer(
		view as unknown as Parameters<typeof createSegmentRenderer>[0],
	);
	const outputCache = createOutputCache();

	let elementRules: readonly ElementRule[] = [];
	let elementFingerprint = '';
	const elementPolicy = createElementRulePolicy(document);
	const unlinkRules = subscribeElementRules(applyElementRules);

	const controller = createPageTranslationController({
		root: document.body ?? document.documentElement,
		view,
		MutationObserver,
		segmenter: createSegmenter({ userExclusions: elementPolicy }),
		registry: createSegmentRegistry(),
		renderer,
		outputCache,
		sendTranslation: (requestId, payload) =>
			send('translation.start', { ...payload, sessionId, translationGeneration }, { requestId }),
		cancelTranslation: async (targetRequestId, reason) => {
			await send('translation.cancel', { targetRequestId, reason, sessionId }).catch(
				() => undefined,
			);
		},
		schedulerOptions: { maxConcurrentOperations: 2 },
	});

	void readElementRules()
		.then(applyElementRules)
		.catch(() => undefined);

	const picker = createElementPickerRuntime({
		document,
		view,
		...(environment.readThemePreference === undefined
			? {}
			: { readThemePreference: environment.readThemePreference }),
		...(environment.readInterfaceLanguagePreference === undefined
			? {}
			: { readInterfaceLanguagePreference: environment.readInterfaceLanguagePreference }),
		onConfirm: async (selection) => {
			await send('elementPicker.capture', {
				sessionId,
				selector: selection.selector,
				label: selection.label,
				matches: selection.matches,
			}).catch(() => undefined);
		},
	});

	let translationGeneration = 0;
	let frameSyncTimer: ReturnType<typeof setTimeout> | undefined;
	const notifyFrames = () => {
		if (frameSyncTimer !== undefined) return;

		frameSyncTimer = setTimeout(() => {
			frameSyncTimer = undefined;
			void send('translation.page.frames.sync', { sessionId }).catch(() => undefined);
		}, 50);
	};
	const frameObserver = new MutationObserver((records) => {
		if (
			records.some(
				(record) =>
					record.type === 'attributes' ||
					[...record.addedNodes, ...record.removedNodes].some(
						(node) =>
							node.nodeType === Node.ELEMENT_NODE &&
							((node as Element).matches('iframe') || (node as Element).querySelector('iframe')),
					),
			)
		)
			notifyFrames();
	});
	const onFrameLoad = (event: Event) => {
		if ((event.target as Element | null)?.nodeName === 'IFRAME') notifyFrames();
	};
	const stopObservingFrames = () => {
		frameObserver.disconnect();
		document.removeEventListener('load', onFrameLoad, true);
		clearTimeout(frameSyncTimer);
		frameSyncTimer = undefined;
	};
	const acceptGeneration = (generation: number | undefined) => {
		if (
			(generation === undefined && translationGeneration > 0) ||
			(generation !== undefined && generation < translationGeneration)
		) {
			throw createProtocolError(
				'STALE_DOCUMENT_SESSION',
				'The translation operation was superseded.',
				{ retryable: false },
			);
		}

		if (generation !== undefined && generation > translationGeneration) {
			controller.cancel();
			translationGeneration = generation;
		}
	};

	const runtime: PageTranslationRuntime = {
		guardCommand: (commandSessionId, generation) => {
			assertDocumentSession(commandSessionId, sessionId);
			acceptGeneration(generation);
		},
		start: (sourceLanguage, targetLanguage, dictionaryFingerprint) => {
			frameObserver.observe(document, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['src', 'srcdoc', 'sandbox'],
			});
			document.addEventListener('load', onFrameLoad, true);
			return startPageTranslation(
				controller,
				sourceLanguage,
				targetLanguage,
				dictionaryFingerprint,
			);
		},
		stop: () => {
			stopObservingFrames();
			controller.stop();
		},
		cancel: () => {
			stopObservingFrames();
			controller.cancel();
		},
		restore: () => {
			stopObservingFrames();
			const report = controller.restore();

			return {
				restored: mapRestoreResult(report),
				report,
				snapshot: serializeSnapshot(controller.snapshot()),
			};
		},
		snapshot: () => serializeSnapshot(controller.snapshot()),
		setElementRules: applyElementRules,
		picker,
		dispose: () => {
			unlinkRules();
			picker.stop();
			stopObservingFrames();
			controller.dispose();
		},
	};

	function applyElementRules(rules: readonly ElementRule[]): void {
		if (rules === elementRules) {
			return;
		}

		elementRules = rules;
		elementPolicy.setRules(rules);

		const fingerprint = elementPolicy.exclusionFingerprint();

		if (fingerprint === elementFingerprint) {
			return;
		}

		elementFingerprint = fingerprint;

		// Applied output was produced under the previous exclusions. Re-running
		// the same pair restores the page first, so no translated text is left
		// inside a region the user just excluded.
		controller.refreshExclusions();
	}

	registration.registerHandler('translation.resolveSource', () => ({
		sourceLanguage: detectSourceLanguage(document),
	}));
	registration.registerHandler('translation.startPage', (payload) => {
		assertDocumentSession(payload.sessionId, sessionId);
		acceptGeneration(payload.translationGeneration);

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

		return { state: runtime.snapshot(), sessionId, translationGeneration };
	});
	registration.registerHandler('translation.stopPage', (payload) => {
		assertDocumentSession(payload.sessionId, sessionId);
		acceptGeneration(payload.translationGeneration);
		runtime.cancel();

		return { stopped: true };
	});
	registration.registerHandler('translation.restore', (payload) => {
		assertDocumentSession(payload.sessionId, sessionId);
		acceptGeneration(payload.translationGeneration);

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
function detectSourceLanguage(document: Document): string | null {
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
