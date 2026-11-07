import type { EngineHost } from '@/engine/host/engine-host';
import type { ProtocolError } from '@/shared/messaging/protocol';
import { createProtocolError } from '@/shared/messaging/protocol';
import type { EngineHostAdapter } from './engine-host-adapter';

export type InProcessEngineHostAdapterOptions = {
	createEngineHost: () => EngineHost;
};

export function createInProcessEngineHostAdapter(
	options: InProcessEngineHostAdapterOptions,
): EngineHostAdapter {
	let engineHost: EngineHost | null = null;
	let destroyed = false;

	function getEngineHost(): EngineHost {
		if (destroyed) {
			throw createDestroyedError();
		}

		if (!engineHost) {
			engineHost = options.createEngineHost();
		}

		return engineHost;
	}

	return {
		initialize: () => Promise.resolve().then(() => getEngineHost().initialize()),
		dispose: (payload) => Promise.resolve().then(() => getEngineHost().dispose(payload)),
		loadModel: (payload) => Promise.resolve().then(() => getEngineHost().loadModel(payload)),
		unloadModel: (payload) => Promise.resolve().then(() => getEngineHost().unloadModel(payload)),
		translate: (payload, options) =>
			Promise.resolve().then(() => getEngineHost().translate(payload, options)),
		cancelTranslation: (payload) =>
			Promise.resolve().then(() => getEngineHost().cancelTranslation(payload)),
		getStatus: () =>
			Promise.resolve().then(() =>
				destroyed ? { status: 'uninitialized', loadedModelIds: [] } : getEngineHost().getStatus(),
			),
		destroy: async () => {
			if (destroyed) {
				return;
			}

			destroyed = true;

			const host = engineHost;
			engineHost = null;

			await host?.dispose({ reason: 'shutdown' });
			await host?.destroy();
		},
	};
}

function createDestroyedError(): ProtocolError {
	return createProtocolError('ENGINE_DISPOSED', 'The engine host adapter has been destroyed.');
}
