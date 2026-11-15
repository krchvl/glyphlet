import type { MessageRouter } from './message-router';
import type { EngineHostAdapter } from './engine/engine-host-adapter';
import { createEngineHandlerRegistration } from './engine/register-engine-handlers';
import { createModelUsageCoordinator } from './models/model-usage-coordinator';
import { createDownloadManager } from './models/download/download-manager';
import type { ModelManager, ModelManagerOptions } from './models/model-manager';
import { createModelHandlerRegistration } from './models/register-model-handlers';
import type { ZstdDecoder } from './models/download/zstd/zstd-decoder';
import { createTranslationHandlerRegistration } from './translation/register-translation-handlers';
import { createTranslationRestoreForwarder } from './translation/register-translation-restore-forwarder';
import { createPageTranslationHandlerRegistration } from './translation/register-page-translation-handlers';
import type { ContentScriptInjector } from './inject-content-scripts';
import { createContentScriptInjector } from './inject-content-scripts';
import { createBannerRuntimeInjector } from './ui/inject-banner-runtime';
import type { BannerRuntimeInjector } from './ui/inject-banner-runtime';
import { createBannerHandlerRegistration } from './ui/register-banner-handlers';
import type { ActiveTabsQuery } from './tabs/active-tab';
import { resolveActiveTab } from './tabs/active-tab';
import { createTranslationService } from './translation/translation-service';
import type { CatalogPairStatus, ModelCheckResult } from '@/shared/messaging';
import type { TabsMessageSender } from '@/shared/transport';
import { createModelCatalog } from '@/models/catalog';

type ActiveBackgroundServices = {
	engineAdapter: EngineHostAdapter;
	modelManager: ModelManager;
};

export type BackgroundServicesDependencies = {
	catalogData: unknown;
	openDatabase: () => Promise<IDBDatabase>;
	createZstdDecoder: (maxOutputBytes: number) => ZstdDecoder;
	createEngineAdapter: () => EngineHostAdapter;
	createModelManager: (options: ModelManagerOptions) => ModelManager;
	translationRestoreSendMessage?: TabsMessageSender;
	pageTranslationSendMessage?: TabsMessageSender;
	tabsQuery?: ActiveTabsQuery;
	contentScriptInjector?: ContentScriptInjector;
	bannerRuntimeInjector?: BannerRuntimeInjector;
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
): Promise<void> {
	if (modelManager) {
		await modelManager.destroy().catch(() => {});
	}

	await engineAdapter.destroy().catch(() => {});
}

export function createBackgroundServices(deps: BackgroundServicesDependencies): BackgroundServices {
	const usageCoordinator = createModelUsageCoordinator();
	let activeServices: ActiveBackgroundServices | null = null;

	const registerHandlers = (router: MessageRouter): void => {
		createBannerHandlerRegistration({
			resolveActiveTab: () => resolveActiveTab(deps.tabsQuery),
			injectBannerRuntime:
				deps.bannerRuntimeInjector ??
				createBannerRuntimeInjector({
					executeScript: (details) => browser.scripting.executeScript(details),
				}),
		})(router);

		const catalog = createModelCatalog(deps.catalogData);

		if (!catalog.success) {
			throw new Error(`The bundled model catalog failed validation: ${catalog.error.message}`);
		}

		const engineAdapter = deps.createEngineAdapter();

		let modelManager: ModelManager | null = null;

		try {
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

			createEngineHandlerRegistration(engineAdapter)(router);
			createModelHandlerRegistration(modelManager)(router);

			const translationService = createTranslationService({
				catalog: catalog.data,
				modelManager,
				engineAdapter,
				usageCoordinator,
			});

			createTranslationHandlerRegistration(translationService)(router);
			createTranslationRestoreForwarder({
				sendMessage: deps.translationRestoreSendMessage,
			})(router);

			router.registerHandler('catalog.languages', () => {
				const pairs = catalog.data.listExecutablePairs();
				const languages = [
					...new Set(pairs.flatMap((pair) => [pair.sourceLanguage, pair.targetLanguage])),
				];

				return { languages, pairs: pairs.map((pair) => ({ ...pair })) };
			});

			router.registerHandler('catalog.pairStatuses', async () => {
				const pairs = catalog.data.listExecutablePairs();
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

					const directRoutes = resolution.candidates.filter(
						(candidate) => candidate.kind === 'direct',
					);
					const routes = await Promise.all(
						directRoutes.map((candidate) => Promise.all(candidate.route.modelIds.map(modelCheck))),
					);

					// The route the pair will actually run through: the first fully
					// installed one, or the first candidate while nothing is installed.
					const models =
						routes.find((route) => route.every((model) => model.available)) ?? routes[0]!;

					statuses.push({
						sourceLanguage: pair.sourceLanguage,
						targetLanguage: pair.targetLanguage,
						ready: routes.some((candidates) => candidates.every((model) => model.available)),
						status: models.some((model) => model.status === 'downloading')
							? 'downloading'
							: models.every((model) => model.available)
								? 'installed'
								: 'not_installed',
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

			createPageTranslationHandlerRegistration({
				catalog: catalog.data,
				modelManager,
				resolveActiveTab: () => resolveActiveTab(deps.tabsQuery),
				injectContentScripts:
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
					}),
				sendMessage: deps.pageTranslationSendMessage,
			})(router);
		} catch (error) {
			void rollbackServices(modelManager, engineAdapter);
			throw error;
		}

		activeServices = { engineAdapter, modelManager };
	};

	const onDestroy = async (): Promise<void> => {
		const current = activeServices;
		activeServices = null;

		if (!current) {
			return;
		}

		const failures: unknown[] = [];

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
