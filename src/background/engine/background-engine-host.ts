import { createEngineHost } from '@/engine/host/engine-host';
import type { EngineHost, EngineHostOptions } from '@/engine/host/engine-host';
import { createModelFileReader } from '@/background/models/model-file-reader';

export type BackgroundEngineHostOptions = {
	workerFactory: () => Worker;
	readModelFiles?: EngineHostOptions['readModelFiles'];
};

export function createBackgroundEngineHost(options: BackgroundEngineHostOptions): EngineHost {
	return createEngineHost({
		workerFactory: options.workerFactory,
		readModelFiles: options.readModelFiles ?? createModelFileReader(),
	});
}
