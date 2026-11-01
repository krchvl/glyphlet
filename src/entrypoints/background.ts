import { createEngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createBackgroundController } from '@/background/background-controller';
import { createEngineHostAdapter } from '@/background/engine/engine-host-adapter';
import { createEngineHandlerRegistration } from '@/background/engine/register-engine-handlers';
import type { EngineHostAdapter } from '@/background/engine/engine-host-adapter';

export default defineBackground(() => {
	// The adapter is terminal after destroy, so every controller start creates a
	// fresh one and destroy/restart cycles keep the engine reachable.
	let adapter: EngineHostAdapter | null = null;

	createBackgroundController({
		registerHandlers: (router) => {
			adapter = createEngineHostAdapter({
				createEngineHost: () =>
					createEngineHost({
						workerFactory: () => new BergamotWorker(),
					}),
			});
			createEngineHandlerRegistration(adapter)(router);
		},
		onDestroy: () => adapter?.destroy(),
	}).start();
});
