import ZstdDecodeWorker from './zstd-decode-worker?worker';

import { createZstdDecoder } from './zstd-decoder';
import type { ZstdDecoder } from './zstd-decoder';

// The ?worker import only works in bundled runtime code, so it lives apart from the
// testable decoder implementation and is injected at the background entrypoint.
export function createDefaultZstdDecoder(maxOutputBytes: number): ZstdDecoder {
	return createZstdDecoder({ createWorker: () => new ZstdDecodeWorker(), maxOutputBytes });
}
