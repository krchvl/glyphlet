import type { RequestType } from '@/shared/messaging';

export const DEFAULT_REQUEST_TIMEOUTS_MS: { [T in RequestType]: number | null } = {
	// A single budget over the whole sequential pipeline: engine initialization,
	// model file reading and loading into the engine, and the translation itself
	// (protocol.md §10). A cold start must not time out mid-pipeline.
	'translation.start': 300_000,
	'translation.cancel': 5_000,
	'translation.restore': 30_000,
	'model.check': 5_000,
	'model.download': null,
	'model.cancelDownload': 5_000,
	'model.delete': 10_000,
	'model.operation.status': 5_000,
	'engine.initialize': 60_000,
	'engine.dispose': 10_000,
	'engine.status': 5_000,
	'engine.loadModel': 120_000,
	'engine.unloadModel': 15_000,
	'engine.translate': 60_000,
	'engine.cancelTranslation': 5_000,
	'zstd.push': 10_000,
	'zstd.close': 5_000,
};
