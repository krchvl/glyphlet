import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createBackgroundController } from '@/background/background-controller';
import { createBackgroundServices } from '@/background/background-wiring';
import { createEngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createBackgroundEngineHost } from '@/background/engine/engine-host-adapter';
import { createOffscreenDocumentSession } from '@/background/engine/offscreen-document-session';
import { createModelManager } from '@/background/models/model-manager';
import { createDefaultZstdDecoder } from '@/background/models/download/zstd/zstd-decoder-factory';
import { createOffscreenZstdDecoderFactory } from '@/background/models/download/zstd/offscreen-zstd-decoder-host';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import { openModelDatabase } from '@/background/storage/model-database';
import catalogData from '@/models/catalog.json';

export default defineBackground(() => {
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
