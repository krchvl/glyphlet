import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createBackgroundController } from '@/background/background-controller';
import { createBackgroundServices } from '@/background/background-wiring';
import { createEngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createBackgroundEngineHost } from '@/background/engine/background-engine-host';
import { createOffscreenDocumentSession } from '@/background/engine/offscreen-document-session';
import { createModelManager } from '@/background/models/model-manager';
import { createDefaultZstdDecoder } from '@/background/models/zstd-decoder-factory';
import { createOffscreenZstdDecoderFactory } from '@/background/models/offscreen-zstd-decoder-host';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import { openModelDatabase } from '@/background/storage/model-database';
import catalogData from '@/models/catalog.json';

export default defineBackground(() => {
	// Chrome MV3 service workers have no Worker constructor, so decoding runs in
	// the offscreen document's worker; Firefox hosts the worker in the background
	// event page directly. The session lets the engine adapter and the decode
	// relay share one Offscreen Document without closing it out from under each
	// other.
	const offscreenSession = createOffscreenDocumentSession();

	const createZstdDecoder =
		import.meta.env.BROWSER === 'firefox'
			? (maxOutputBytes: number) => createDefaultZstdDecoder(maxOutputBytes)
			: createOffscreenZstdDecoderFactory({ session: offscreenSession });

	createBackgroundController({
		...createBackgroundServices({
			catalogData,
			openDatabase: openModelDatabase,
			createZstdDecoder,
			createEngineAdapter: () =>
				createEngineHostAdapter({
					createEngineHost: () =>
						createBackgroundEngineHost({
							workerFactory: () => new BergamotWorker(),
						}),
					session: offscreenSession,
				}),
			createModelManager,
		}),
		senderPolicy: createBackgroundSenderPolicy(),
	}).start();
});
