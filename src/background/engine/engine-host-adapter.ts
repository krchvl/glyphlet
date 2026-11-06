import type { EngineHost } from '@/engine/host/engine-host';
import type { TransportChannel } from '@/shared/transport';
import type {
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineStatusResult,
} from '@/shared/messaging';
import type { OffscreenDocumentSession } from './offscreen-document-session';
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
	// Shared Offscreen Document lifetime: lets the engine adapter and the model
	// decode relay own one document without closing it out from under each other.
	session?: OffscreenDocumentSession;
};

export function createEngineHostAdapter(options: EngineHostAdapterOptions): EngineHostAdapter {
	if (import.meta.env.BROWSER === 'firefox') {
		return createInProcessEngineHostAdapter({ createEngineHost: options.createEngineHost });
	}

	return createOffscreenEngineHostAdapter({
		channel: options.channel,
		session: options.session,
		offscreenApi: options.offscreenApi,
		discovery: options.discovery,
		contextUrl: options.contextUrl,
	});
}
