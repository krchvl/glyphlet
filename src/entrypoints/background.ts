import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createBackgroundController } from '@/background/background-controller';
import { createEngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createEngineHandlerRegistration } from '@/background/engine/register-engine-handlers';

export default defineBackground(() => {
	const adapter = createEngineHostAdapter({
		createEngineHost: () =>
			createEngineHost({
				workerFactory: () => new BergamotWorker(),
			}),
	});

	createBackgroundController({
		registerHandlers: createEngineHandlerRegistration(adapter),
		onDestroy: () => adapter.destroy(),
	}).start();
});
