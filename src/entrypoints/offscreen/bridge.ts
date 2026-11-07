import type { EngineHost } from '@/engine/host/engine-host';
import { createRuntimeChannel } from '@/shared/transport/channels/runtime';
import { createTransport } from '@/shared/transport/transport';
import type { TransportChannel } from '@/shared/transport/types';

export type EngineHostBridgeOptions = {
	createEngineHost: () => EngineHost;
	channel?: TransportChannel;
	isTrustedSender?: (sender: unknown) => boolean;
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

export function isInternalExtensionSender(sender: unknown): boolean {
	if (typeof sender !== 'object' || sender === null) {
		return false;
	}

	const candidate = sender as { id?: unknown; origin?: unknown; url?: unknown };

	if (candidate.id !== browser.runtime.id) {
		return false;
	}

	// Both fields are set by the browser and cannot be forged by the caller. Content
	// scripts share the extension id but carry the host page origin and URL. `origin`
	// may legitimately differ from `url` (about:blank, sandboxed frames), so a present
	// origin is authoritative and must match; the URL is only a fallback for senders
	// that provide no origin at all.
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	if (typeof candidate.origin === 'string') {
		return candidate.origin === extensionOrigin;
	}

	return typeof candidate.url === 'string' && candidate.url.startsWith(`${extensionOrigin}/`);
}
