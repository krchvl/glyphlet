import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { setupZstdDecodeRelay } from '@/background/models/zstd-decode-relay';
import { createDefaultZstdDecoder } from '@/background/models/zstd-decoder-factory';
import { setupEngineHostBridge } from './bridge';

setupEngineHostBridge({
	createEngineHost: () =>
		createEngineHost({
			workerFactory: () => new BergamotWorker(),
		}),
	registerHandlers: (transport) =>
		setupZstdDecodeRelay(transport, {
			createZstdDecoder: (maxOutputBytes) => createDefaultZstdDecoder(maxOutputBytes),
		}),
});
