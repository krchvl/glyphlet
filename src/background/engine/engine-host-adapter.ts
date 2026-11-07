import type { EngineHost } from '@/engine/host/engine-host';
import type { TransportChannel } from '@/shared/transport';
import type {
	EngineCancelTranslationPayload,
	EngineCancelTranslationResult,
	EngineDisposePayload,
	EngineDisposeResult,
	EngineInitializeResult,
	EngineLoadModelPayload,
	EngineLoadModelResult,
	EngineStatusResult,
	EngineUnloadModelPayload,
	EngineUnloadModelResult,
} from '@/shared/messaging';
import type { WorkerTranslatePayload, WorkerTranslateResult } from '@/shared/engine-contracts';
import type { OffscreenDocumentSession } from './offscreen-document-session';
import { createInProcessEngineHostAdapter } from './in-process-engine-host-adapter';
import { createOffscreenEngineHostAdapter } from './offscreen-engine-host-adapter';
import type { EngineContextDiscovery, OffscreenDocumentApi } from './offscreen-engine-host-adapter';

export type EngineHostAdapter = {
	initialize: () => Promise<EngineInitializeResult>;
	dispose: (payload: EngineDisposePayload) => Promise<EngineDisposeResult>;
	loadModel: (payload: EngineLoadModelPayload) => Promise<EngineLoadModelResult>;
	unloadModel: (payload: EngineUnloadModelPayload) => Promise<EngineUnloadModelResult>;
	translate: (
		payload: WorkerTranslatePayload,
		options?: { requestId?: string },
	) => Promise<WorkerTranslateResult>;
	cancelTranslation: (
		payload: EngineCancelTranslationPayload,
	) => Promise<EngineCancelTranslationResult>;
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
