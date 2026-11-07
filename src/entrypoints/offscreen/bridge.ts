import type { EngineHost } from '@/engine/host/engine-host';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createTransport } from '@/shared/transport/transport';
import { isInternalExtensionSender } from '@/shared/transport/sender';
import type { RequestSender } from '@/shared/transport/sender';
import type { TransportChannel } from '@/shared/transport/types';

export type EngineHostBridgeOptions = {
	createEngineHost: () => EngineHost;
	channel?: TransportChannel;
	isTrustedSender?: (sender: RequestSender | undefined) => boolean;
	// Extension point for additional offscreen-hosted handlers (the model decode
	// relay) that share the bridge's single runtime channel listener.
	registerHandlers?: (transport: ReturnType<typeof createTransport>) => void;
};

export function setupEngineHostBridge(options: EngineHostBridgeOptions): void {
	let engineHost: EngineHost | null = null;

	function getEngineHost(): EngineHost {
		if (!engineHost) {
			engineHost = options.createEngineHost();

			engineHost.onStatusChanged((event) => {
				void transport.publish('engine.status.changed', event);
			});
		}

		return engineHost;
	}

	const transport = createTransport(
		options.channel ??
			createRuntimeChannel({
				isTrustedSender: options.isTrustedSender ?? isInternalExtensionSender,
			}),
	);

	transport.onRequest('engine.initialize', () =>
		Promise.resolve().then(() => getEngineHost().initialize()),
	);
	transport.onRequest('engine.dispose', (payload) =>
		Promise.resolve().then(() => getEngineHost().dispose(payload)),
	);
	transport.onRequest('engine.status', () =>
		Promise.resolve().then(() => getEngineHost().getStatus()),
	);
	transport.onRequest('engine.loadModel', (payload) =>
		Promise.resolve().then(() => getEngineHost().loadModel(payload)),
	);
	transport.onRequest('engine.unloadModel', (payload) =>
		Promise.resolve().then(() => getEngineHost().unloadModel(payload)),
	);
	transport.onRequest('engine.translate', (payload, context) =>
		Promise.resolve().then(() =>
			getEngineHost().translate(payload, { requestId: context.requestId }),
		),
	);
	transport.onRequest('engine.cancelTranslation', (payload) =>
		Promise.resolve().then(() => getEngineHost().cancelTranslation(payload)),
	);

	options.registerHandlers?.(transport);
}
