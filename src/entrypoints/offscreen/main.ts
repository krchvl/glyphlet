import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createModelFileReader } from '@/background/models/model-file-reader';
import { setupZstdDecodeRelay } from '@/background/models/zstd/zstd-decode-relay';
import { createDefaultZstdDecoder } from '@/background/models/zstd/zstd-decoder-factory';
import { setupEngineHostBridge } from './bridge';

setupEngineHostBridge({
	createEngineHost: () =>
		createEngineHost({
			workerFactory: () => new BergamotWorker(),
			readModelFiles: createModelFileReader(),
		}),
	registerHandlers: (transport) =>
		setupZstdDecodeRelay(transport, {
			createZstdDecoder: (maxOutputBytes) => createDefaultZstdDecoder(maxOutputBytes),
		}),
});
