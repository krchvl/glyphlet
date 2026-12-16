import type { FrameCoordinator } from './frame-coordinator';
import type { MessageRouter } from '@/background/message-router';
import type { ModelCatalogApi } from '@/models/catalog';
import { candidateModelIds } from '@/models/route-candidate';
import type { RouteCandidate } from '@/models/route-candidate';
import type { ModelManager } from '@/background/models/model-manager';
import { resolveSupportedLanguageTag } from '@/shared/languages';
import { createProtocolError, isProtocolError } from '@/shared/messaging/protocol';
import { createTabTransport } from '@/shared/transport';
import type { RequestContext, TabsMessageSender } from '@/shared/transport';
import type {
	ModelCheckResult,
	PageModelStatus,
	PageStateSnapshot,
	TranslationPageDownloadResult,
	TranslationPageDownloadStatusResult,
	TranslationPageHelloResult,
	TranslationStartPagePayload,
} from '@/shared/messaging';
import type { ContentScriptInjector } from '@/background/inject-content-scripts';
import { isContentScriptSender } from '@/shared/transport';
import type { PairModelOperations } from '@/background/models/pair-operations';

import type { DocumentSessionRegistry } from '../ui/document-session-registry';

export type PageTranslationHandlerOptions = {
	coordinator?: FrameCoordinator;
	catalog: ModelCatalogApi;
	modelManager: ModelManager;
	pairOperations: PairModelOperations;
	// Which terminology rules the translation service will run, so the page can key the outputs it
	// already cached by them instead of replaying answers older rules produced.
	dictionaryFingerprint: () => Promise<string>;
	resolveActiveTab: () => Promise<{ tabId: number } | { tabId: null }>;
	injectContentScripts: ContentScriptInjector;
	sendMessage?: TabsMessageSender;
	sessions: DocumentSessionRegistry;
};

type PageStartPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	expectedTabId?: number;
	sessionId?: string;
};

type PagePreparePayload = {
	sourceLanguage: string;
	targetLanguage: string;
	expectedTabId?: number;
	sessionId?: string;
};

type PageExpectedPayload = { expectedTabId?: number; sessionId?: string };

type PageDownloadPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	sessionId?: string;
};

type PageDownloadStatusPayload = {
	sourceLanguage: string;
	targetLanguage: string;
	operationIds: string[];
	sessionId?: string;
};

type PageHelloPayload = { sessionId: string };

type PageContext =
	| { kind: 'ok'; tabId: number; sessionId?: string }
	| { kind: 'no-tab'; tabId: null }
	| { kind: 'tab-changed'; tabId: number };

const TOP_FRAME_ID = 0;

export function createPageTranslationHandlerRegistration(
	options: PageTranslationHandlerOptions,
): (router: MessageRouter) => void {
	return (router: MessageRouter): void => {
		router.registerHandler('translation.page.start', (payload, context) =>
			runPageStart(options, payload, context),
		);
		router.registerHandler('translation.page.prepare', (payload, context) =>
			runPagePrepare(options, payload, context),
		);
		router.registerHandler('translation.page.state', (payload, context) =>
			runPageState(options, payload, context),
		);
		router.registerHandler('translation.page.cancel', (payload, context) =>
			runPageCancel(options, payload, context),
		);
		router.registerHandler('translation.page.restore', (payload, context) =>
			runPageRestore(options, payload, context),
		);
		router.registerHandler('translation.page.download', (payload, context) =>
			runPageDownload(options, payload, context),
		);
		router.registerHandler('translation.page.downloadStatus', (payload, context) =>
			runPageDownloadStatus(options, payload, context),
		);
		router.registerHandler('translation.page.cancelDownload', (payload, context) =>
			runPageCancelDownload(options, payload, context),
		);
		router.registerHandler('translation.page.hello', (payload, context) =>
			runPageHello(options, payload, context),
		);
		router.registerHandler('translation.page.frames.sync', async (payload, context) => {
			const tabId = context.sender?.tabId;
			if (
				!isContentScriptSender(context.sender) ||
				context.sender?.extensionId !== browser.runtime.id ||
				tabId === undefined ||
				(await options.sessions.check(
					tabId,
					{ sessionId: payload.sessionId, documentId: context.sender.documentId },
					context.sender.frameId ?? 0,
				)) !== 'ok'
			)
				throw staleDocumentSession('Unknown frame session.');
			void options.coordinator?.sync(tabId).catch(() => undefined);
			return { registered: true };
		});
	};
}

async function resolvePageContext(
	options: PageTranslationHandlerOptions,
	payload: { expectedTabId?: number; sessionId?: string },
	context: RequestContext,
): Promise<PageContext> {
	if (isContentScriptSender(context.sender)) {
		if (context.sender?.extensionId !== browser.runtime.id)
			throw invalidPayload('Unknown extension sender.');
		const tabId = context.sender?.tabId;

		if (tabId === undefined) {
			throw invalidPayload('The content sender does not carry a tab id.');
		}

		if (context.sender?.frameId !== undefined && context.sender.frameId !== TOP_FRAME_ID) {
			throw invalidPayload('Page translation must be requested from the top frame.');
		}

		const sessionId = await requireDocumentSession(
			options,
			tabId,
			payload.sessionId,
			context.sender?.documentId,
		);

		return { kind: 'ok', tabId, sessionId };
	}

	const resolved = await options.resolveActiveTab();

	if (resolved.tabId === null) {
		return { kind: 'no-tab', tabId: null };
	}

	if (payload.expectedTabId !== undefined && resolved.tabId !== payload.expectedTabId) {
		return { kind: 'tab-changed', tabId: resolved.tabId };
	}

	return { kind: 'ok', tabId: resolved.tabId };
}

async function requireDocumentSession(
	options: PageTranslationHandlerOptions,
	tabId: number,
	sessionId: string | undefined,
	documentId: string | undefined,
): Promise<string> {
	if (sessionId === undefined) {
		throw staleDocumentSession('The request does not carry a document session.');
	}

	const status = await options.sessions.check(tabId, { sessionId, documentId });

	if (status === 'stale') {
		throw staleDocumentSession('The document session is no longer current.');
	}

	if (status === 'unknown') {
		await options.sessions.register(tabId, { sessionId, documentId });
	}

	return sessionId;
}

async function injectAndSend<TResult>(
	options: PageTranslationHandlerOptions,
	tabId: number,
	type:
		| 'translation.resolveSource'
		| 'translation.startPage'
		| 'translation.stateQuery'
		| 'translation.stopPage'
		| 'translation.restore',
	payload: Record<string, unknown>,
): Promise<TResult> {
	await options.injectContentScripts(tabId);

	const transport = createTabTransport(
		{ tabId, frameId: TOP_FRAME_ID },
		{ sendMessage: options.sendMessage },
	);

	return (await transport
		.send(type as never, payload as never)
		.then((result) => result as TResult)
		.finally(() => transport.destroy())) as TResult;
}

function invalidPayload(message: string): ReturnType<typeof createProtocolError> {
	return createProtocolError('INVALID_PAYLOAD', message, { retryable: false });
}

function staleDocumentSession(message: string): ReturnType<typeof createProtocolError> {
	return createProtocolError('STALE_DOCUMENT_SESSION', message, { retryable: false });
}

function unsupportedLanguagePair(
	sourceLanguage: string,
	targetLanguage: string,
): ReturnType<typeof createProtocolError> {
	return createProtocolError(
		'UNSUPPORTED_LANGUAGE_PAIR',
		`The pair ${sourceLanguage} → ${targetLanguage} is not supported by the installed translation models.`,
		{
			details: { sourceLanguage, targetLanguage },
			retryable: false,
		},
	);
}

function resolveRouteCandidates(
	catalog: ModelCatalogApi,
	sourceLanguage: string,
	targetLanguage: string,
): readonly RouteCandidate[] {
	const resolution = catalog.resolveRouteCandidates(sourceLanguage, targetLanguage);

	if (resolution.status === 'unsupported') {
		throw unsupportedLanguagePair(sourceLanguage, targetLanguage);
	}

	if (resolution.status === 'identity') {
		return [];
	}

	if (resolution.candidates.length === 0) {
		throw createProtocolError(
			'UNSUPPORTED_ROUTE',
			`The pair ${sourceLanguage} → ${targetLanguage} has no executable route.`,
			{
				details: { reason: 'route', sourceLanguage, targetLanguage },
				retryable: false,
			},
		);
	}

	return resolution.candidates;
}

function resolveRouteModelIds(
	catalog: ModelCatalogApi,
	sourceLanguage: string,
	targetLanguage: string,
): string[] {
	return [
		...new Set(
			resolveRouteCandidates(catalog, sourceLanguage, targetLanguage).flatMap(candidateModelIds),
		),
	];
}

function selectPreflightRoute(
	routes: readonly (readonly ModelCheckResult[])[],
): readonly ModelCheckResult[] {
	const ready = routes.find((checks) => checks.every((check) => check.available));

	if (ready) {
		return ready;
	}

	const downloadable = routes.find((checks) =>
		checks.every((check) => check.available || check.status !== 'corrupted'),
	);

	return downloadable ?? routes[0]!;
}

// Resolves 'auto' through the page itself; an explicitly chosen code passes
// through unchanged (invalid codes fail payload validation in the caller).
async function resolvePageSource(
	options: PageTranslationHandlerOptions,
	tabId: number,
	sourceLanguage: string,
): Promise<string> {
	if (sourceLanguage !== 'auto') {
		return sourceLanguage;
	}

	const result = await injectAndSend<{ sourceLanguage: string | null }>(
		options,
		tabId,
		'translation.resolveSource',
		{ tabId, frameId: TOP_FRAME_ID },
	);

	if (result.sourceLanguage === null) {
		throw createProtocolError(
			'SOURCE_LANGUAGE_UNDETECTED',
			'The page does not declare a language; choose the source language manually.',
			{ retryable: false },
		);
	}

	// The declared tag is resolved against the executable pairs with the same
	// script- and region-aware policy as the banner: an explicit script must
	// match (zh-Hant-TW → zh-hant) and an ambiguous bare language (zh against
	// both zh-hans and zh-hant) is refused instead of guessed.
	const resolved = resolveSupportedLanguageTag(result.sourceLanguage, [
		...new Set(options.catalog.listExecutablePairs().map((pair) => pair.sourceLanguage)),
	]);

	if (resolved === null) {
		throw createProtocolError(
			'SOURCE_LANGUAGE_UNDETECTED',
			'The page declares a language the installed models do not support; choose the source language manually.',
			{ retryable: false },
		);
	}

	return resolved;
}

async function preflightModels(
	options: PageTranslationHandlerOptions,
	sourceLanguage: string,
	targetLanguage: string,
): Promise<PageModelStatus[]> {
	const candidates = resolveRouteCandidates(options.catalog, sourceLanguage, targetLanguage);

	if (candidates.length === 0) {
		return [];
	}

	const routes = await Promise.all(
		candidates.map((candidate) =>
			Promise.all(
				candidateModelIds(candidate).map((modelId) => options.modelManager.checkModel(modelId)),
			),
		),
	);
	const checks = selectPreflightRoute(routes);

	return checks
		.filter((check) => !check.available)
		.map((check) => {
			const model: PageModelStatus = { modelId: check.modelId, status: check.status };

			if (check.operationId !== undefined) {
				model.operationId = check.operationId;
			}

			return model;
		});
}

async function runPageStart(
	options: PageTranslationHandlerOptions,
	payload: PageStartPayload,
	requestContext: RequestContext,
): Promise<{
	started: boolean;
	state?: PageStateSnapshot;
	missingModels?: PageModelStatus[];
	reason?: 'tab-changed';
	tabId: number | null;
}> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind === 'no-tab') {
		return { started: false, tabId: null };
	}

	if (context.kind === 'tab-changed') {
		return { started: false, reason: 'tab-changed', tabId: context.tabId };
	}

	const generation = await options.coordinator?.reserve(context.tabId);

	// For active-tab callers the document identity is captured before the
	// preflight and re-verified right before the start: a navigation inside
	// the same tab would otherwise leave the translation running on the new
	// document. Content callers carry their own session instead.
	const capturedSession =
		context.sessionId === undefined ? await options.sessions.get(context.tabId) : null;

	const sourceLanguage = await resolvePageSource(options, context.tabId, payload.sourceLanguage);
	const missingModels = await preflightModels(options, sourceLanguage, payload.targetLanguage);

	if (missingModels.length > 0) {
		return { started: false, missingModels, tabId: context.tabId };
	}

	// The active tab can change while the model checks run, so active-tab
	// callers are re-verified right before the translation starts. Content
	// callers are pinned to their own tab instead.
	let verifiedSession: { sessionId: string } | undefined;

	if (context.sessionId === undefined) {
		const recheck = await resolvePageContext(
			options,
			{ expectedTabId: context.tabId },
			requestContext,
		);

		if (recheck.kind !== 'ok') {
			return { started: false, reason: 'tab-changed', tabId: recheck.tabId };
		}

		const currentSession = await options.sessions.get(context.tabId);

		if ((capturedSession?.sessionId ?? null) !== (currentSession?.sessionId ?? null)) {
			return { started: false, reason: 'tab-changed', tabId: context.tabId };
		}

		verifiedSession = currentSession;
	}

	if (options.coordinator && generation !== undefined) {
		const state = await options.coordinator.start(
			context.tabId,
			buildStartPagePayload({
				tabId: context.tabId,
				sourceLanguage,
				targetLanguage: payload.targetLanguage,
				sessionId: context.sessionId ?? verifiedSession?.sessionId,
				dictionaryFingerprint: await activeDictionaryFingerprint(options),
			}),
			generation,
		);
		return { started: true, state, tabId: context.tabId };
	}

	const result = await injectAndSend<{ state: PageStateSnapshot }>(
		options,
		context.tabId,
		'translation.startPage',
		buildStartPagePayload({
			tabId: context.tabId,
			sourceLanguage,
			targetLanguage: payload.targetLanguage,
			// The verified session identity is the one the preflight checked: a
			// later registry read could belong to a navigation that raced the
			// recheck.
			sessionId: context.sessionId ?? verifiedSession?.sessionId,
			// Read last so the version describes the rules the first segment will be translated
			// against rather than those that were active when the start arrived.
			dictionaryFingerprint: await activeDictionaryFingerprint(options),
		}),
	);

	return { started: true, state: result.state, tabId: context.tabId };
}

function buildStartPagePayload(input: {
	tabId: number;
	sourceLanguage: string;
	targetLanguage: string;
	sessionId?: string;
	dictionaryFingerprint?: string;
}): TranslationStartPagePayload {
	const payload: TranslationStartPagePayload = {
		tabId: input.tabId,
		frameId: TOP_FRAME_ID,
		sourceLanguage: input.sourceLanguage,
		targetLanguage: input.targetLanguage,
	};

	if (input.sessionId !== undefined) {
		payload.sessionId = input.sessionId;
	}

	if (input.dictionaryFingerprint !== undefined) {
		payload.dictionaryFingerprint = input.dictionaryFingerprint;
	}

	return payload;
}

// The started page only needs the version for cache bookkeeping, so a dictionary layer that cannot
// answer sends no version instead of failing the translation the user asked for.
async function activeDictionaryFingerprint(
	options: PageTranslationHandlerOptions,
): Promise<string | undefined> {
	try {
		return await options.dictionaryFingerprint();
	} catch {
		return undefined;
	}
}

async function runPagePrepare(
	options: PageTranslationHandlerOptions,
	payload: PagePreparePayload,
	requestContext: RequestContext,
): Promise<{ sourceLanguage: string; missingModels?: PageModelStatus[]; tabId: number | null }> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind === 'no-tab') {
		return { sourceLanguage: payload.sourceLanguage, tabId: null };
	}

	if (context.kind === 'tab-changed') {
		return { sourceLanguage: payload.sourceLanguage, tabId: context.tabId };
	}

	const sourceLanguage = await resolvePageSource(options, context.tabId, payload.sourceLanguage);
	const missingModels = await preflightModels(options, sourceLanguage, payload.targetLanguage);

	return { sourceLanguage, missingModels, tabId: context.tabId };
}

async function runPageState(
	options: PageTranslationHandlerOptions,
	payload: PageExpectedPayload,
	requestContext: RequestContext,
): Promise<{ state: PageStateSnapshot | null; tabId: number | null }> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind === 'no-tab') {
		return { state: null, tabId: null };
	}

	if (context.kind === 'tab-changed') {
		return { state: null, tabId: context.tabId };
	}

	if (options.coordinator) {
		const state = await options.coordinator.state(context.tabId);
		if (state) return { state, tabId: context.tabId };
	}

	try {
		const sessionId = context.sessionId ?? (await options.sessions.get(context.tabId))?.sessionId;
		const result = await injectAndSend<{ state: PageStateSnapshot }>(
			options,
			context.tabId,
			'translation.stateQuery',
			{ tabId: context.tabId, frameId: TOP_FRAME_ID, sessionId },
		);

		return { state: result.state, tabId: context.tabId };
	} catch (error) {
		// A tab that cannot carry the content runtime (restricted injection
		// target, no receiver yet, closed tab) has no page state to report.
		// Any other protocol error — a stale session, a validation failure, an
		// internal error — is a meaningful verdict the caller must see instead
		// of a masked idle state.
		if (isProtocolError(error) && error.code !== 'TRANSPORT_ERROR') {
			throw error;
		}

		return { state: null, tabId: context.tabId };
	}
}

async function runPageCancel(
	options: PageTranslationHandlerOptions,
	payload: PageExpectedPayload,
	requestContext: RequestContext,
): Promise<{ stopped: boolean; reason?: 'tab-changed'; tabId: number | null }> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind === 'no-tab') {
		return { stopped: false, tabId: null };
	}

	if (context.kind === 'tab-changed') {
		return { stopped: false, reason: 'tab-changed', tabId: context.tabId };
	}

	if (options.coordinator)
		return {
			stopped: await options.coordinator.finish(context.tabId, false),
			tabId: context.tabId,
		};

	const sessionId = context.sessionId ?? (await options.sessions.get(context.tabId))?.sessionId;
	const result = await injectAndSend<{ stopped: boolean }>(
		options,
		context.tabId,
		'translation.stopPage',
		{ tabId: context.tabId, frameId: TOP_FRAME_ID, sessionId },
	);

	return { stopped: result.stopped, tabId: context.tabId };
}

async function runPageRestore(
	options: PageTranslationHandlerOptions,
	payload: PageExpectedPayload,
	requestContext: RequestContext,
): Promise<{ restored: boolean; reason?: 'tab-changed'; tabId: number | null }> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind === 'no-tab') {
		return { restored: false, tabId: null };
	}

	if (context.kind === 'tab-changed') {
		return { restored: false, reason: 'tab-changed', tabId: context.tabId };
	}

	if (options.coordinator)
		return {
			restored: await options.coordinator.finish(context.tabId, true),
			tabId: context.tabId,
		};

	const sessionId = context.sessionId ?? (await options.sessions.get(context.tabId))?.sessionId;
	const result = await injectAndSend<{ restored: boolean }>(
		options,
		context.tabId,
		'translation.restore',
		{ tabId: context.tabId, frameId: TOP_FRAME_ID, sessionId },
	);

	return { restored: result.restored, tabId: context.tabId };
}

async function runPageDownload(
	options: PageTranslationHandlerOptions,
	payload: PageDownloadPayload,
	requestContext: RequestContext,
): Promise<TranslationPageDownloadResult> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind !== 'ok') {
		return { models: [], tabId: context.tabId };
	}

	const missingModels = await preflightModels(
		options,
		payload.sourceLanguage,
		payload.targetLanguage,
	);
	const models: TranslationPageDownloadResult['models'] = [];

	for (const missing of missingModels) {
		let operationId = missing.operationId;

		if (operationId === undefined) {
			const accepted = await options.modelManager.download(
				missing.modelId,
				pageDownloadConsumer(context.tabId),
			);

			operationId = accepted.operationId;
		}

		models.push({ modelId: missing.modelId, operationId });
	}

	return { models, tabId: context.tabId };
}

// Closing the banner during a model download aborts it (content.md §6.1):
// the operation-level cancel goes through the shared pair operations so the
// banner cannot cancel models of pairs it is not translating.
async function runPageCancelDownload(
	options: PageTranslationHandlerOptions,
	payload: {
		sourceLanguage: string;
		targetLanguage: string;
		expectedTabId?: number;
		sessionId?: string;
	},
	requestContext: RequestContext,
): Promise<{ cancelled: boolean }> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind !== 'ok') {
		return { cancelled: false };
	}

	const result = await options.pairOperations.cancelPairDownload(
		payload.sourceLanguage,
		payload.targetLanguage,
		pageDownloadConsumer(context.tabId),
	);

	return { cancelled: result.cancelledModelIds.length > 0 };
}

function pageDownloadConsumer(tabId: number): string {
	return `page:${tabId}`;
}

async function runPageDownloadStatus(
	options: PageTranslationHandlerOptions,
	payload: PageDownloadStatusPayload,
	requestContext: RequestContext,
): Promise<TranslationPageDownloadStatusResult> {
	const context = await resolvePageContext(options, payload, requestContext);

	if (context.kind !== 'ok') {
		return { operations: [], tabId: context.tabId };
	}

	const modelIds = new Set(
		resolveRouteModelIds(options.catalog, payload.sourceLanguage, payload.targetLanguage),
	);
	const operations: TranslationPageDownloadStatusResult['operations'] = [];

	for (const operationId of payload.operationIds) {
		let operation;

		try {
			operation = await options.modelManager.getOperationStatus(operationId);
		} catch {
			throw invalidPayload('The download operation is unknown.');
		}

		if (!modelIds.has(operation.modelId)) {
			throw invalidPayload('The download operation does not belong to the requested pair.');
		}

		const item: TranslationPageDownloadStatusResult['operations'][number] = {
			modelId: operation.modelId,
			operationId: operation.operationId,
			status: operation.status,
		};

		if (operation.error !== undefined) {
			item.error = operation.error;
		}

		operations.push(item);
	}

	return { operations, tabId: context.tabId };
}

async function runPageHello(
	options: PageTranslationHandlerOptions,
	payload: PageHelloPayload,
	context: RequestContext,
): Promise<TranslationPageHelloResult> {
	if (
		!isContentScriptSender(context.sender) ||
		context.sender?.extensionId !== browser.runtime.id
	) {
		throw invalidPayload('Document sessions are registered by content scripts only.');
	}

	const tabId = context.sender?.tabId;

	if (tabId === undefined) {
		throw invalidPayload('The content sender does not carry a tab id.');
	}

	if (options.coordinator) {
		await options.coordinator.register(
			tabId,
			context.sender?.frameId ?? 0,
			payload.sessionId,
			context.sender?.documentId,
		);
		return { registered: true };
	}

	await options.sessions.register(
		tabId,
		{
			sessionId: payload.sessionId,
			...(context.sender?.documentId !== undefined
				? { documentId: context.sender.documentId }
				: {}),
		},
		context.sender?.frameId ?? 0,
	);

	return { registered: true };
}
