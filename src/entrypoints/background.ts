import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createBackgroundController } from '@/background/background-controller';
import { createEngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createEngineHandlerRegistration } from '@/background/engine/register-engine-handlers';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createModelManager } from '@/background/models/model-manager';
import type { ModelManager } from '@/background/models/model-manager';
import { createModelHandlerRegistration } from '@/background/models/register-model-handlers';
import { createDownloadManager } from '@/background/models/download-manager';
import { createDefaultZstdDecoder } from '@/background/models/zstd-decoder-factory';
import { openModelDatabase } from '@/background/storage/model-database';
import { createModelCatalog } from '@/models';
import catalogData from '@/models/catalog.json';

export default defineBackground(() => {
	// Both adapters are terminal after destroy, so every controller start creates
	// fresh instances and destroy/restart cycles keep the engine and models usable.
	let engineAdapter: EngineHostAdapter | null = null;
	let modelManager: ModelManager | null = null;

	createBackgroundController({
		registerHandlers: (router) => {
			engineAdapter = createEngineHostAdapter({
				createEngineHost: () =>
					createEngineHost({
						workerFactory: () => new BergamotWorker(),
					}),
			});
			createEngineHandlerRegistration(engineAdapter)(router);

			const catalog = createModelCatalog(catalogData);

			if (!catalog.success) {
				throw new Error(`The bundled model catalog failed validation: ${catalog.error.message}`);
			}

			modelManager = createModelManager({
				catalog: catalog.data,
				openDatabase: openModelDatabase,
				createDownloadManager: () =>
					createDownloadManager({ createZstdDecoder: createDefaultZstdDecoder }),
				publish: (type, payload) => router.publish(type, payload),
			});
			createModelHandlerRegistration(modelManager)(router);
		},
		onDestroy: async () => {
			await modelManager?.destroy();
			await engineAdapter?.destroy();
		},
	}).start();
});
