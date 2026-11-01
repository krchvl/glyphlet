import type { EngineHost } from '@/engine/host/engine-host';
import type { TransportChannel } from '@/shared/transport';
import type {
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineStatusResult,
} from '@/shared/messaging';
import { createInProcessEngineHostAdapter } from './in-process-engine-host-adapter';
import { createOffscreenEngineHostAdapter } from './offscreen-engine-host-adapter';
import type { EngineContextDiscovery, OffscreenDocumentApi } from './offscreen-engine-host-adapter';

export type EngineHostAdapter = {
	initialize: () => Promise<EngineInitializeResult>;
	dispose: (payload: EngineDisposePayload) => Promise<EngineDisposeResult>;
	getStatus: () => Promise<EngineStatusResult>;
	destroy: () => Promise<void>;
};

export type EngineHostAdapterOptions = {
	createEngineHost: () => EngineHost;
	channel?: TransportChannel;
	offscreenApi?: OffscreenDocumentApi;
	discovery?: Partial<EngineContextDiscovery>;
	contextUrl?: string;
};

export function createEngineHostAdapter(options: EngineHostAdapterOptions): EngineHostAdapter {
	if (import.meta.env.BROWSER === 'firefox') {
		return createInProcessEngineHostAdapter({ createEngineHost: options.createEngineHost });
	}

	return createOffscreenEngineHostAdapter({
		channel: options.channel,
		offscreenApi: options.offscreenApi,
		discovery: options.discovery,
		contextUrl: options.contextUrl,
	});
}
