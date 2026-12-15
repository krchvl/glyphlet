import { createEngineHost } from '@/engine/host/engine-host';
import { createEngineHostPool } from '@/engine/host/engine-host-pool';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createModelFileReader } from '@/background/models/persistence/model-file-reader';
import { setupZstdDecodeRelay } from '@/background/models/download/zstd/zstd-decode-relay';
import { createDefaultZstdDecoder } from '@/background/models/download/zstd/zstd-decoder-factory';

import { setupEngineHostBridge } from './offscreen/bridge';

// The offscreen engine host. Loaded from /offscreen.html, which lives in public/ so
// the page and its worker URLs stay on the extension origin in dev mode too.
export default defineUnlistedScript(() => {
	setupEngineHostBridge({
		createEngineHost: () =>
			createEngineHostPool({
				createHost: () =>
					createEngineHost({
						workerFactory: () => new BergamotWorker(),
						readModelFiles: createModelFileReader(),
					}),
			}),
		registerHandlers: (transport) =>
			setupZstdDecodeRelay(transport, {
				createZstdDecoder: (maxOutputBytes) => createDefaultZstdDecoder(maxOutputBytes),
			}),
	});
});
