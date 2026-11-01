import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { setupEngineHostBridge } from './bridge';

setupEngineHostBridge({
	createEngineHost: () =>
		createEngineHost({
			workerFactory: () => new BergamotWorker(),
		}),
});
