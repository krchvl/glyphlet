import { describe, expect, it, vi } from 'vitest';

import { createMessageRouter } from './message-router';
import { allowAnySender, createBackgroundSenderPolicy } from './sender-policy';
import { createTransport } from '@/shared/transport';
import type { RequestSender } from '@/shared/transport';
import { createMemoryBus } from '@/shared/transport/channels/memory';
import type { RequestType } from '@/shared/messaging';

const RESTRICTED_TYPES = [
	'engine.initialize',
	'engine.dispose',
	'engine.status',
	'model.download',
	'model.cancelDownload',
	'model.delete',
] as const satisfies readonly RequestType[];

const PUBLIC_TYPES = [
	'model.check',
	'model.operation.status',
] as const satisfies readonly RequestType[];

function internalSender(): RequestSender {
	const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;

	return {
		extensionId: browser.runtime.id,
		url: `${extensionOrigin}/background.js`,
	};
}

function contentScriptSender(): RequestSender {
	return {
		extensionId: browser.runtime.id,
		origin: 'https://page.example',
		url: 'https://page.example/article',
		tabId: 7,
		frameId: 0,
	};
}

describe('createBackgroundSenderPolicy', () => {
	it.each([...RESTRICTED_TYPES])('restricts %s to internal senders', (type) => {
		const policy = createBackgroundSenderPolicy();
		const entry = policy[type];

		expect(entry).toBeDefined();
		expect(entry!(internalSender())).toBe(true);
		expect(entry!(contentScriptSender())).toBe(false);
		expect(entry!(undefined)).toBe(false);
	});

	it.each([...PUBLIC_TYPES])('allows any sender for %s', (type) => {
		expect(createBackgroundSenderPolicy()[type]).toBe(allowAnySender);
	});
});

type MatrixSenderKind = 'extension page' | 'content script';

const MATRIX_CASES: ReadonlyArray<readonly [RequestType, MatrixSenderKind]> = [
	...RESTRICTED_TYPES.map((type) => [type, 'content script'] as const),
	...PUBLIC_TYPES.map((type) => [type, 'content script'] as const),
	...RESTRICTED_TYPES.map((type) => [type, 'extension page'] as const),
	...PUBLIC_TYPES.map((type) => [type, 'extension page'] as const),
];

const REQUEST_PAYLOADS: { [T in RequestType]: unknown } = {
	'engine.initialize': {},
	'engine.dispose': {},
	'engine.status': {},
	'engine.loadModel': {
		modelId: 'en-es',
		revision: 'rev-1',
		sourceLanguage: 'en',
		targetLanguage: 'es',
	},
	'engine.unloadModel': { modelId: 'en-es' },
	'engine.translate': { modelIds: ['en-es'], segments: ['Hello'] },
	'engine.cancelTranslation': { targetRequestId: 'req-1' },
	'model.check': { modelId: 'en-es' },
	'model.download': { modelId: 'en-es' },
	'model.cancelDownload': { operationId: 'op-1' },
	'model.delete': { modelId: 'en-es' },
	'model.operation.status': { operationId: 'op-1' },
	'translation.start': { tabId: 1, sourceLanguage: 'en', targetLanguage: 'es', text: 'Hello' },
	'translation.cancel': { tabId: 1 },
	'translation.restore': { tabId: 1 },
	'zstd.push': { operationId: 'op-1', chunk: 'AAAA', offset: 0, isLast: false },
	'zstd.close': { operationId: 'op-1' },
};

const HANDLER_RESULTS: Partial<{ [T in RequestType]: unknown }> = {
	'engine.initialize': { initialized: true, loadedModelIds: [] },
	'engine.dispose': { disposed: true },
	'engine.status': { status: 'ready', loadedModelIds: [] },
	'model.check': { modelId: 'en-es', available: true, status: 'installed' },
	'model.download': { operationId: 'op-1', status: 'accepted' },
	'model.cancelDownload': { cancelled: true },
	'model.delete': { modelId: 'en-es', deleted: true },
	'model.operation.status': {
		operationId: 'op-1',
		modelId: 'en-es',
		status: 'downloading',
		downloadedBytes: 1024,
		totalBytes: 4096,
	},
};

function createPolicyHarness(sender: RequestSender) {
	const bus = createMemoryBus();
	const router = createMessageRouter({
		channel: bus.connect(),
		senderPolicy: createBackgroundSenderPolicy(),
	});

	const handlers = new Map<RequestType, ReturnType<typeof vi.fn>>();

	for (const type of Object.keys(HANDLER_RESULTS) as RequestType[]) {
		const handler = vi.fn(() => HANDLER_RESULTS[type]);
		handlers.set(type, handler);
		router.registerHandler(type, handler as never);
	}

	const client = createTransport(bus.connect({ sender }));

	return { router, client, handlers };
}

describe('background sender policy end-to-end', () => {
	it.each(MATRIX_CASES)('%s × %s', async (type, senderKind) => {
		const denied = senderKind === 'content script' && RESTRICTED_TYPES.includes(type as never);
		const { router, client, handlers } = createPolicyHarness(
			senderKind === 'content script' ? contentScriptSender() : internalSender(),
		);

		const request = client.send(type, REQUEST_PAYLOADS[type] as never);

		if (denied) {
			await expect(request).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
			expect(handlers.get(type)).not.toHaveBeenCalled();
		} else {
			await expect(request).resolves.toEqual(HANDLER_RESULTS[type]);
			expect(handlers.get(type)).toHaveBeenCalledTimes(1);
		}

		client.destroy();
		router.destroy();
	});
});

describe('background sender policy response boundaries', () => {
	it('answers model.operation.status for a content script with protocol fields only', async () => {
		const bus = createMemoryBus();
		const router = createMessageRouter({
			channel: bus.connect(),
			senderPolicy: createBackgroundSenderPolicy(),
		});

		router.registerHandler('model.operation.status', () => ({
			operationId: 'op-1',
			modelId: 'en-es',
			status: 'downloading',
			downloadedBytes: 1024,
			totalBytes: 4096,
		}));

		const contentClient = bus.connect({ sender: contentScriptSender() });

		const response = (await contentClient.send({
			protocolVersion: 1,
			type: 'model.operation.status',
			payload: { operationId: 'op-1' },
			requestId: 'req-1',
		})) as { payload?: { data?: Record<string, unknown> } };

		expect(response).toEqual({
			protocolVersion: 1,
			type: 'response',
			requestId: 'req-1',
			payload: {
				success: true,
				data: {
					operationId: 'op-1',
					modelId: 'en-es',
					status: 'downloading',
					downloadedBytes: 1024,
					totalBytes: 4096,
				},
			},
		});

		router.destroy();
	});
});
