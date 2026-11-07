import { describe, expect, it } from 'vitest';
import { createRequestMessage } from '@/shared/messaging/protocol';
import { createAdapterChannel } from '@/shared/transport/channels/adapter';
import type { MessagingAdapter, RawRuntimeListener } from '@/shared/transport/channels/adapter';
import { setupEngineHostBridge, isInternalExtensionSender } from './bridge';
import type { EngineHost } from '@/engine/host/engine-host';

function createFakeEngineHost() {
	const calls: string[] = [];

	const host: EngineHost = {
		initialize: async () => {
			calls.push('initialize');
			return { initialized: true, loadedModelIds: [] };
		},
		dispose: async (payload) => {
			calls.push(`dispose:${payload.reason ?? 'none'}`);
			return { disposed: true };
		},
		loadModel: async (payload) => {
			calls.push(`loadModel:${payload.modelId}:${payload.revision}`);
			return { modelId: payload.modelId, reused: false };
		},
		unloadModel: async (payload) => {
			calls.push(`unloadModel:${payload.modelId}`);
			return { unloaded: true };
		},
		translate: async (payload, options) => {
			calls.push(`translate:${options?.requestId ?? 'none'}`);
			return {
				segments: payload.segments.map((text, index) => ({
					index,
					text,
					sentences: [],
				})),
			};
		},
		cancelTranslation: async (payload) => {
			calls.push(`cancelTranslation:${payload.targetRequestId}`);
			return { cancelled: true };
		},
		getStatus: () => {
			calls.push('getStatus');
			return { status: 'uninitialized', loadedModelIds: [] };
		},
		onStatusChanged: () => () => {},
		destroy: async () => {
			calls.push('destroy');
		},
	};

	return { host, calls };
}

function createBridgeHarness(isTrustedSender: (sender: unknown) => boolean) {
	const { host, calls } = createFakeEngineHost();
	let runtimeListener: RawRuntimeListener | null = null;

	const adapter: MessagingAdapter = {
		id: 'chrome',
		sendMessage: async () => undefined,
		addMessageListener: (listener) => {
			runtimeListener = listener;

			return () => {
				runtimeListener = null;
			};
		},
		classifyDeliveryError: () => 'unknown',
	};

	setupEngineHostBridge({
		createEngineHost: () => host,
		channel: createAdapterChannel(adapter, { isTrustedSender }),
	});

	return {
		calls,
		deliver: (message: unknown, sender: unknown) =>
			new Promise<unknown>((resolve) => {
				let settled = false;
				const willRespond = runtimeListener!(message, sender, (response) => {
					if (!settled) {
						settled = true;
						resolve(response);
					}
				});

				if (!willRespond && !settled) {
					resolve(undefined);
				}
			}),
	};
}

function extensionOrigin(): string {
	return new URL(browser.runtime.getURL('/offscreen.html')).origin;
}

describe('isInternalExtensionSender', () => {
	it('accepts extension-internal senders by matching origin', () => {
		expect(
			isInternalExtensionSender({
				id: browser.runtime.id,
				origin: extensionOrigin(),
				url: `${extensionOrigin()}/background.js`,
			}),
		).toBe(true);
	});

	it('falls back to the URL only when the sender provides no origin', () => {
		expect(
			isInternalExtensionSender({
				id: browser.runtime.id,
				url: `${extensionOrigin()}/popup.html`,
			}),
		).toBe(true);
	});

	it('rejects contradictory senders with a trusted URL but a foreign origin', () => {
		expect(
			isInternalExtensionSender({
				id: browser.runtime.id,
				origin: 'https://unrelated.example',
				url: `${extensionOrigin()}/popup.html`,
			}),
		).toBe(false);
	});

	it('rejects content-script senders that share the extension id', () => {
		expect(
			isInternalExtensionSender({
				id: browser.runtime.id,
				origin: 'https://page.example',
				url: 'https://page.example/article',
			}),
		).toBe(false);
	});

	it('rejects senders from other extensions and missing senders', () => {
		expect(
			isInternalExtensionSender({
				id: 'another-extension',
				origin: 'chrome-extension://another-extension',
				url: 'chrome-extension://another-extension/popup.html',
			}),
		).toBe(false);
		expect(isInternalExtensionSender(undefined)).toBe(false);
	});
});

describe('setupEngineHostBridge', () => {
	it('handles requests from a trusted internal sender', async () => {
		const harness = createBridgeHarness(isInternalExtensionSender);

		const response = await harness.deliver(createRequestMessage('engine.status', {}), {
			id: browser.runtime.id,
			origin: extensionOrigin(),
			url: `${extensionOrigin()}/background.js`,
		});

		expect(response).toMatchObject({
			type: 'response',
			payload: { success: true, data: { status: 'uninitialized', loadedModelIds: [] } },
		});
		expect(harness.calls).toEqual(['getStatus']);
	});

	it('ignores requests from a content-script sender', async () => {
		const harness = createBridgeHarness(isInternalExtensionSender);

		const response = await harness.deliver(createRequestMessage('engine.status', {}), {
			id: browser.runtime.id,
			origin: 'https://page.example',
			url: 'https://page.example/article',
		});

		expect(response).toBeUndefined();
		expect(harness.calls).toEqual([]);
	});

	it('ignores requests from other extensions', async () => {
		const harness = createBridgeHarness(isInternalExtensionSender);

		const response = await harness.deliver(createRequestMessage('engine.status', {}), {
			id: 'another-extension',
			origin: 'chrome-extension://another-extension',
			url: 'chrome-extension://another-extension/popup.html',
		});

		expect(response).toBeUndefined();
		expect(harness.calls).toEqual([]);
	});
});

describe('setupEngineHostBridge model operations', () => {
	it('passes the envelope requestId to the engine host for translation correlation', async () => {
		const harness = createBridgeHarness(isInternalExtensionSender);

		const request = createRequestMessage('engine.translate', {
			modelIds: ['en-es'],
			segments: ['Hello'],
		});

		await harness.deliver(
			{ ...request, requestId: 'translation-req-1' },
			{
				id: browser.runtime.id,
				origin: extensionOrigin(),
				url: `${extensionOrigin()}/background.js`,
			},
		);

		expect(harness.calls).toEqual(['translate:translation-req-1']);
	});

	it('forwards loadModel with the byte-free reference payload', async () => {
		const harness = createBridgeHarness(isInternalExtensionSender);

		const request = createRequestMessage('engine.loadModel', {
			modelId: 'en-es',
			revision: 'rev-1',
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		await harness.deliver(request, {
			id: browser.runtime.id,
			origin: extensionOrigin(),
			url: `${extensionOrigin()}/background.js`,
		});

		expect(harness.calls).toEqual(['loadModel:en-es:rev-1']);
	});
});
