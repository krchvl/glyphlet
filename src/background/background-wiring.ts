import type { MessageRouter } from './message-router';
import type { EngineHostAdapter } from './engine/engine-host-adapter';
import { createEngineHandlerRegistration } from './engine/register-engine-handlers';
import { createModelUsageCoordinator } from './models/model-usage-coordinator';
import { createDownloadManager } from './models/download-manager';
import type { ModelManager, ModelManagerOptions } from './models/model-manager';
import { createModelHandlerRegistration } from './models/register-model-handlers';
import type { ZstdDecoder } from './models/zstd-decoder';
import { createModelCatalog } from '@/models';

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
};

export type BackgroundServices = {
	registerHandlers: (router: MessageRouter) => void;
	onDestroy: () => Promise<void>;
};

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

			createEngineHandlerRegistration(engineAdapter)(router);
			createModelHandlerRegistration(modelManager)(router);
		} catch (error) {
			void rollbackServices(modelManager, engineAdapter);
			throw error;
		}

		activeServices = { engineAdapter, modelManager };
	};

	const onDestroy = async (): Promise<void> => {
		const current = activeServices;
		activeServices = null;

		if (current) {
			await current.modelManager.destroy();
			await current.engineAdapter.destroy();
		}
	};

	return { registerHandlers, onDestroy };
}
