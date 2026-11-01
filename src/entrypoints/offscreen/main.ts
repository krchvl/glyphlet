import { createEngineHost } from '@/engine/host/engine-host';
import type { EngineHost } from '@/engine/host/engine-host';
import BergamotWorker from '@/engine/worker/bergamot-worker?worker';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createTransport } from '@/shared/transport/transport';

let engineHost: EngineHost | null = null;

function getEngineHost(): EngineHost {
	if (!engineHost) {
		engineHost = createEngineHost({
			workerFactory: () => new BergamotWorker(),
		});

		engineHost.onStatusChanged((event) => {
			void transport.publish('engine.status.changed', event);
		});
	}

	return engineHost;
}

const transport = createTransport(createRuntimeChannel());

transport.onRequest('engine.initialize', () =>
	Promise.resolve().then(() => getEngineHost().initialize()),
);
transport.onRequest('engine.dispose', (payload) =>
	Promise.resolve().then(() => getEngineHost().dispose(payload)),
);
transport.onRequest('engine.status', () =>
	Promise.resolve().then(() => getEngineHost().getStatus()),
);
