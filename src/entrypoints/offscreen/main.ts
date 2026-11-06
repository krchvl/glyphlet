import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createModelFileReader } from '@/background/models/model-file-reader';
import { setupZstdDecodeRelay } from '@/background/models/zstd-decode-relay';
import { createDefaultZstdDecoder } from '@/background/models/zstd-decoder-factory';
import { setupEngineHostBridge } from './bridge';

setupEngineHostBridge({
	createEngineHost: () =>
		createEngineHost({
			workerFactory: () => new BergamotWorker(),
			// The offscreen document shares the extension origin with the background,
			// so model files are read from the same IndexedDB here instead of being
			// pushed through runtime messaging (bergamot.md §5.1).
			readModelFiles: createModelFileReader(),
		}),
	registerHandlers: (transport) =>
		setupZstdDecodeRelay(transport, {
			createZstdDecoder: (maxOutputBytes) => createDefaultZstdDecoder(maxOutputBytes),
		}),
});
