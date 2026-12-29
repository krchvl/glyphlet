import { createTranslationAdmission } from './translation/translation-admission';
import { createFrameCoordinator } from './translation/frame-coordinator';
import type { FrameCoordinator, FrameNavigationApi } from './translation/frame-coordinator';
import type { MessageRouter } from './message-router';
import type { EngineHostAdapter } from './engine/engine-host-adapter';
import { createEngineHandlerRegistration } from './engine/register-engine-handlers';
import { createModelUsageCoordinator } from './models/model-usage-coordinator';
import { createDownloadManager } from './models/download/download-manager';
import type { ModelManager, ModelManagerOptions } from './models/model-manager';
import { createModelHandlerRegistration } from './models/register-model-handlers';
import {
	createPairModelHandlerRegistration,
	createPairModelOperations,
} from './models/pair-operations';
import type { ZstdDecoder } from './models/download/zstd/zstd-decoder';
import { createTranslationHandlerRegistration } from './translation/register-translation-handlers';
import { createTranslationRestoreForwarder } from './translation/register-translation-restore-forwarder';
import { createPageTranslationHandlerRegistration } from './translation/register-page-translation-handlers';
import type { ContentScriptInjector } from './inject-content-scripts';
import { createContentScriptInjector, supportsDocumentAddressing } from './inject-content-scripts';
import { createPageControls } from './ui/page-controls';
import type { PageControls } from './ui/page-controls';
import { registerFirstRunOpener } from './ui/first-run';
import { createPageRuntimeLifecycle } from './ui/page-runtime-lifecycle';
import type { NavigationLifecycleApi, PageRuntimeLifecycle } from './ui/page-runtime-lifecycle';
import { createDocumentSessionRegistry } from './ui/document-session-registry';
import type { DocumentSessionRegistry } from './ui/document-session-registry';
import { hasFullPageAccess } from './ui/page-access';
import type { ActiveTabsQuery } from './tabs/active-tab';
import { resolveActiveTab } from './tabs/active-tab';
import { createTranslationService } from './translation/translation-service';
import { createOverlayLanguage } from './translation/overlay-provider';
import { createDictionaryHandlerRegistration } from './dictionaries/register-dictionary-handlers';
import { registerElementRuleHandlers } from './element-rules/register-element-rule-handlers';
import { createDictionaryService } from './dictionaries/dictionary-service';
import type { DictionaryService } from './dictionaries/dictionary-service';
import type {
	CatalogLanguagesResult,
	CatalogModelInfoPayload,
	CatalogModelInfoResult,
	CatalogPairStatus,
	CatalogPairStatusState,
	ModelCheckResult,
} from '@/shared/messaging';
import type { TabsMessageSender } from '@/shared/transport';
import { createTabTransport } from '@/shared/transport';
import { createModelCatalog } from '@/models/catalog';
import { candidateModelIds } from '@/models/route-candidate';

type ActiveBackgroundServices = {
	engineAdapter: EngineHostAdapter;
	modelManager: ModelManager;
	pageRuntimeLifecycle: PageRuntimeLifecycle;
	pageControls: PageControls;
	dictionaryService: DictionaryService;
	frameCoordinator?: FrameCoordinator;
	stopFirstRunOpener?: () => void;
};

export type BackgroundServicesDependencies = {
	catalogData: unknown;
	frameNavigation?: FrameNavigationApi | null;
	openDatabase: () => Promise<IDBDatabase>;
	openDictionaryDatabase?: () => Promise<IDBDatabase>;
	createZstdDecoder: (maxOutputBytes: number) => ZstdDecoder;
	createEngineAdapter: () => EngineHostAdapter;
	createModelManager: (options: ModelManagerOptions) => ModelManager;
	translationRestoreSendMessage?: TabsMessageSender;
	pageTranslationSendMessage?: TabsMessageSender;
	tabsQuery?: ActiveTabsQuery;
	contentScriptInjector?: ContentScriptInjector;
	pageRuntimeInjector?: ContentScriptInjector;
	pageRuntimeLifecycle?: PageRuntimeLifecycle;
	documentSessions?: DocumentSessionRegistry;
	hasPageAccess?: () => Promise<boolean>;
	pageTeardownSendMessage?: TabsMessageSender;
};

export type BackgroundServices = {
	registerHandlers: (router: MessageRouter) => void;
	onDestroy: () => Promise<void>;
};

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function rollbackServices(
	modelManager: ModelManager | null,
	engineAdapter: EngineHostAdapter,
	dictionaryService: DictionaryService | null,
): Promise<void> {
	dictionaryService?.close();

	if (modelManager) {
		await modelManager.destroy().catch(() => {});
	}

	await engineAdapter.destroy().catch(() => {});
}

function createTabRequestSender(
	type: 'ui.page.teardown',
	sendMessage: TabsMessageSender | undefined,
): (tabId: number) => Promise<unknown> {
	return async (tabId: number): Promise<unknown> => {
		const transport = createTabTransport({ tabId, frameId: 0 }, { sendMessage });

		try {
			return await transport.send(type, { tabId, frameId: 0 });
		} finally {
			transport.destroy();
		}
	};
}

export function createBackgroundServices(deps: BackgroundServicesDependencies): BackgroundServices {
	const usageCoordinator = createModelUsageCoordinator();
	let activeServices: ActiveBackgroundServices | null = null;
	let stopFirstRunOpener: (() => void) | undefined;

	const registerHandlers = (router: MessageRouter): void => {
		const contentScriptInjector =
			deps.contentScriptInjector ??
			createContentScriptInjector({
				executeScript: (details) => browser.scripting.executeScript(details),
				getBrowserInfo: async () => {
					const info = (
						browser.runtime as {
							getBrowserInfo?: () => Promise<{ name: string; version: string }>;
						}
					).getBrowserInfo;

					return typeof info === 'function' ? await info.call(browser.runtime) : undefined;
				},
			});

		const pageRuntimeInjector = deps.pageRuntimeInjector ?? contentScriptInjector;

		const sessions = deps.documentSessions ?? createDocumentSessionRegistry();
		const navigation =
			deps.frameNavigation === undefined ? browser.webNavigation : deps.frameNavigation;
		let frameCoordinator: FrameCoordinator | undefined;
		const pageControls = createPageControls({
			sessions,
			resolveActiveTab: () => resolveActiveTab(deps.tabsQuery),
			inject: pageRuntimeInjector,
			hasPageAccess: deps.hasPageAccess ?? (() => hasFullPageAccess()),
			sendMessage: deps.pageTranslationSendMessage,
		});
		pageControls.register(router);
		registerElementRuleHandlers(router, {
			sessions,
			sendMessage: deps.pageTranslationSendMessage,
		});
		const sendTeardown = createTabRequestSender('ui.page.teardown', deps.pageTeardownSendMessage);

		const pageRuntimeLifecycle =
			deps.pageRuntimeLifecycle ??
			createPageRuntimeLifecycle({
				injectPageRuntime: pageRuntimeInjector,
				hasPageAccess: deps.hasPageAccess ?? (() => hasFullPageAccess()),
				sessions,
				navigation: navigation as NavigationLifecycleApi | null,
				onReady: pageControls.checkAutomatic,
				onTabRemoved: (tabId) => {
					void frameCoordinator?.clear(tabId).catch(() => undefined);
				},
				sendTeardown: async (tabId) => {
					await frameCoordinator?.teardown(tabId);
					return (await sendTeardown(tabId)) as { disposed: boolean };
				},
			});

		router.registerHandler('ui.page.sync', async () => ({
			synced: await pageRuntimeLifecycle.syncOpenTabs(),
		}));

		const catalog = createModelCatalog(deps.catalogData);

		if (!catalog.success) {
			throw new Error(`The bundled model catalog failed validation: ${catalog.error.message}`);
		}

		const engineAdapter = deps.createEngineAdapter();

		// One language rule shared by the request path and the editing surface: a phrase stored under
		// an alias the catalog folds to another tag is the phrase a request resolves to.
		const overlayLanguage = createOverlayLanguage(catalog.data);

		let modelManager: ModelManager | null = null;
		let dictionaryService: DictionaryService | null = null;

		try {
			// The dictionary store keeps its own connection, so a database that cannot be opened
			// leaves the model services running and the overlay answering with no rules.
			dictionaryService = createDictionaryService({
				openDatabase: deps.openDictionaryDatabase,
			});

			modelManager = deps.createModelManager({
				catalog: catalog.data,
				openDatabase: deps.openDatabase,
				createDownloadManager: () =>
					createDownloadManager({ createZstdDecoder: deps.createZstdDecoder }),
				publish: (type, payload) => router.publish(type, payload),
				usageCoordinator,
				unloadModel: async (modelId) => {
					await engineAdapter.unloadModel({ modelId });
				},
			});

			// Handlers run while the services are alive; the narrowed alias lets
			// the async callbacks below use the manager without null re-checks.
			const activeModelManager = modelManager as ModelManager;
			const activeDictionaryService = dictionaryService as DictionaryService;
			const pairOperations = createPairModelOperations({
				catalog: catalog.data,
				manager: activeModelManager,
			});

			createEngineHandlerRegistration(engineAdapter)(router);
			createModelHandlerRegistration(modelManager)(router);
			createPairModelHandlerRegistration(pairOperations)(router);

			const translationService = createTranslationService({
				catalog: catalog.data,
				modelManager,
				engineAdapter,
				usageCoordinator,
				overlay: dictionaryService.overlay,
			});

			const admission = createTranslationAdmission(translationService);
			frameCoordinator = navigation
				? createFrameCoordinator({
						navigation: navigation as FrameNavigationApi,
						sessions,
						inject: contentScriptInjector,
						sendMessage: deps.pageTranslationSendMessage,
						storage: browser.storage?.session,
						canAddressDocument: supportsDocumentAddressing(),
						cancelDocument: admission.cancelDocument,
						hasAccess: deps.hasPageAccess ?? (() => hasFullPageAccess()),
					})
				: undefined;
			createDictionaryHandlerRegistration(dictionaryService, overlayLanguage)(router);

			createTranslationHandlerRegistration(
				translationService,
				frameCoordinator ? { admission, authorize: frameCoordinator.authorize } : undefined,
			)(router);
			createTranslationRestoreForwarder({
				sendMessage: deps.translationRestoreSendMessage,
			})(router);

			let languagesResult: CatalogLanguagesResult | null = null;

			router.registerHandler('catalog.languages', () => {
				if (!languagesResult) {
					const pairs = catalog.data.listExecutablePairs();
					const languages = [
						...new Set(pairs.flatMap((pair) => [pair.sourceLanguage, pair.targetLanguage])),
					];

					languagesResult = { languages, pairs: pairs.map((pair) => ({ ...pair })) };
				}

				return languagesResult;
			});

			router.registerHandler('catalog.pairStatuses', async () => {
				const pairs = catalog.data.listExecutablePairs();
				const loadedModelIds = await engineAdapter
					.getStatus()
					.then((status) => new Set(status.loadedModelIds))
					.catch(() => new Set<string>());
				const checks = new Map<string, Promise<ModelCheckResult>>();
				const modelCheck = (modelId: string): Promise<ModelCheckResult> => {
					const cached = checks.get(modelId);

					if (cached) {
						return cached;
					}

					const pending = activeModelManager.checkModel(modelId);
					checks.set(modelId, pending);

					return pending;
				};

				const sumBytes = (
					models: readonly ModelCheckResult[],
					field: 'installedBytes' | 'downloadBytes',
				): number | undefined => {
					const values = models.map((model) => model[field]).filter((value) => value !== undefined);

					return values.length === models.length && models.length > 0
						? values.reduce((sum, value) => sum + value, 0)
						: undefined;
				};

				const statuses: CatalogPairStatus[] = [];

				for (const pair of pairs) {
					const resolution = catalog.data.resolveRouteCandidates(
						pair.sourceLanguage,
						pair.targetLanguage,
					);

					if (resolution.status !== 'supported') {
						continue;
					}

					const routes = await Promise.all(
						resolution.candidates.map((candidate) =>
							Promise.all(candidateModelIds(candidate).map(modelCheck)),
						),
					);

					// The route the pair will actually run through: the first fully
					// installed one, or the first candidate while nothing is installed.
					const installedIndex = routes.findIndex((route) =>
						route.every((model) => model.available),
					);
					const routeIndex = installedIndex >= 0 ? installedIndex : 0;
					const models = routes[routeIndex]!;
					const candidate = resolution.candidates[routeIndex]!;

					// A shared model can download for another pair while this route still misses a
					// leg. Only a route whose remaining models are already prepared counts as being
					// downloaded as a whole; otherwise the pair would appear merely because a model
					// it shares with another route is in flight.
					const allPrepared = models.every(
						(model) => model.available || model.status === 'downloading',
					);
					const downloading = allPrepared && models.some((model) => model.status === 'downloading');
					const allAvailable = models.every((model) => model.available);
					const allLoaded =
						allAvailable && models.every((model) => loadedModelIds.has(model.modelId));

					let pairStatus: CatalogPairStatusState;

					if (downloading) {
						pairStatus = 'downloading';
					} else if (allLoaded) {
						pairStatus = 'loaded';
					} else if (allAvailable) {
						pairStatus = 'installed';
					} else {
						pairStatus = 'not_installed';
					}

					const routeModelIds = candidateModelIds(candidate);

					statuses.push({
						sourceLanguage: pair.sourceLanguage,
						targetLanguage: pair.targetLanguage,
						ready: routes.some((candidates) => candidates.every((model) => model.available)),
						status: pairStatus,
						modelIds: routeModelIds,
						...(candidate.kind === 'pivot'
							? { viaLanguage: candidate.legs[0]!.targetLanguage }
							: {}),
						installedAt: models.reduce<number | undefined>(
							(latest, model) =>
								model.installedAt !== undefined &&
								(latest === undefined || model.installedAt > latest)
									? model.installedAt
									: latest,
							undefined,
						),
						installedBytes: sumBytes(models, 'installedBytes'),
						downloadBytes: sumBytes(models, 'downloadBytes'),
					});
				}

				return { statuses };
			});

			router.registerHandler('catalog.modelInfo', async (payload: CatalogModelInfoPayload) => {
				const entry = catalog.data.findModel(payload.modelId);

				if (entry === undefined) {
					throw new Error(`Model ${payload.modelId} not found in catalog.`);
				}

				const result: CatalogModelInfoResult = {
					id: entry.id,
					revision: entry.revision,
					name: entry.name,
					sourceLanguage: entry.sourceLanguage,
					targetLanguage: entry.targetLanguage,
					architecture: entry.architecture,
					upstreamVersion: entry.upstreamVersion,
					runtimeCompatibility: {
						modelFormatVersion: entry.runtimeCompatibility.modelFormatVersion,
						gemmPrecision: entry.runtimeCompatibility.gemmPrecision,
					},
					files: entry.files.map((file) => ({
						id: file.id,
						role: file.role,
						sizeBytes: file.sizeBytes,
						sha256: file.sha256,
						sources: file.sources.map((source) => ({
							provider: source.provider,
							url: source.url,
							sizeBytes: source.sizeBytes,
							sha256: source.sha256,
							encoding: source.encoding,
						})),
						provenance: {
							recordId: file.provenance.recordId,
							lastModified: file.provenance.lastModified,
						},
					})),
					license: {
						spdxId: entry.license.spdxId,
						url: entry.license.url,
					},
				};

				return result;
			});

			createPageTranslationHandlerRegistration({
				coordinator: frameCoordinator,
				catalog: catalog.data,
				modelManager,
				pairOperations,
				// The dictionary service turns every storage fault into an empty snapshot, and the
				// page-start handler treats a rejection as no version reported.
				dictionaryFingerprint: () =>
					activeDictionaryService.state().then((state) => state.fingerprint),
				resolveActiveTab: () => resolveActiveTab(deps.tabsQuery),
				injectContentScripts: contentScriptInjector,
				sendMessage: deps.pageTranslationSendMessage,
				sessions,
			})(router);
			// Inside the same guarded section as the registrations: a synchronous
			// failure while wiring the tab listeners must tear down the whole
			// unpublished service generation, not leak the router's dependencies.
			pageControls.start();
			pageRuntimeLifecycle.start();
			stopFirstRunOpener = registerFirstRunOpener();
		} catch (error) {
			pageRuntimeLifecycle.stop();
			pageControls.stop();
			stopFirstRunOpener?.();
			frameCoordinator?.destroy();
			void rollbackServices(modelManager, engineAdapter, dictionaryService);
			throw error;
		}

		activeServices = {
			engineAdapter,
			modelManager,
			pageRuntimeLifecycle,
			pageControls,
			dictionaryService,
			frameCoordinator,
			stopFirstRunOpener,
		};
	};

	const onDestroy = async (): Promise<void> => {
		const current = activeServices;
		activeServices = null;

		if (!current) {
			return;
		}

		current.stopFirstRunOpener?.();
		current.pageRuntimeLifecycle.stop();
		current.pageControls.stop();
		current.frameCoordinator?.destroy();

		const failures: unknown[] = [];

		try {
			current.dictionaryService.close();
		} catch (error) {
			failures.push(error);
		}

		try {
			await current.modelManager.destroy();
		} catch (error) {
			failures.push(error);
		}

		try {
			await current.engineAdapter.destroy();
		} catch (error) {
			failures.push(error);
		}

		if (failures.length === 1) {
			throw failures[0]!;
		}

		if (failures.length > 1) {
			throw new Error(
				`Background service cleanup failed: ${failures.map((failure) => describeError(failure)).join('; ')}.`,
			);
		}
	};

	return { registerHandlers, onDestroy };
}
