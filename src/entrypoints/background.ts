import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createBackgroundController } from '@/background/background-controller';
import { createEngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createEngineHandlerRegistration } from '@/background/engine/register-engine-handlers';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createModelManager } from '@/background/models/model-manager';
import type { ModelManager } from '@/background/models/model-manager';
import { createModelHandlerRegistration } from '@/background/models/register-model-handlers';
import { createModelUsageCoordinator } from '@/background/models/model-usage-coordinator';
import { createDownloadManager } from '@/background/models/download-manager';
import { createDefaultZstdDecoder } from '@/background/models/zstd-decoder-factory';
import { createOffscreenZstdDecoderFactory } from '@/background/models/offscreen-zstd-decoder-host';
import { createOffscreenDocumentSession } from '@/background/engine/offscreen-document-session';
import { openModelDatabase } from '@/background/storage/model-database';
import { createModelCatalog } from '@/models';
import catalogData from '@/models/catalog.json';

export default defineBackground(() => {
	// Both adapters are terminal after destroy, so every controller start creates
	// fresh instances and destroy/restart cycles keep the engine and models usable.
	let engineAdapter: EngineHostAdapter | null = null;
	let modelManager: ModelManager | null = null;

	// Chrome MV3 service workers have no Worker constructor, so decoding runs in
	// the offscreen document's worker; Firefox hosts the worker in the background
	// event page directly. The session lets the engine adapter and the decode
	// relay share one Offscreen Document without closing it out from under each
	// other.
	const offscreenSession = createOffscreenDocumentSession();

	// Runtime model usage against deletion (models.md §10.1): translation leases
	// and the delete flow drain through this shared coordinator.
	const usageCoordinator = createModelUsageCoordinator();
	const createZstdDecoder =
		import.meta.env.BROWSER === 'firefox'
			? (maxOutputBytes: number) => createDefaultZstdDecoder(maxOutputBytes)
			: createOffscreenZstdDecoderFactory({ session: offscreenSession });

	createBackgroundController({
		registerHandlers: (router) => {
			engineAdapter = createEngineHostAdapter({
				createEngineHost: () =>
					createEngineHost({
						workerFactory: () => new BergamotWorker(),
					}),
				session: offscreenSession,
			});
			createEngineHandlerRegistration(engineAdapter)(router);

			const catalog = createModelCatalog(catalogData);

			if (!catalog.success) {
				throw new Error(`The bundled model catalog failed validation: ${catalog.error.message}`);
			}

			modelManager = createModelManager({
				catalog: catalog.data,
				openDatabase: openModelDatabase,
				createDownloadManager: () => createDownloadManager({ createZstdDecoder }),
				publish: (type, payload) => router.publish(type, payload),
				usageCoordinator,
				unloadModel: async (modelId) => {
					await engineAdapter?.unloadModel({ modelId });
				},
			});
			createModelHandlerRegistration(modelManager)(router);
		},
		onDestroy: async () => {
			await modelManager?.destroy();
			await engineAdapter?.destroy();
		},
	}).start();
});
