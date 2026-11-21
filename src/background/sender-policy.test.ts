import { describe, expect, it, vi } from 'vitest';

import { createMessageRouter } from './message-router';
import { allowAnySender, createBackgroundSenderPolicy } from './sender-policy';
import { createTransport } from '@/shared/transport';
import type { RequestSender } from '@/shared/transport';
import { createMemoryBus } from '@/shared/transport/testing';
import type { RequestType } from '@/shared/messaging';

const INTERNAL_ONLY_TYPES = [
	'engine.initialize',
	'engine.dispose',
	'engine.status',
	'model.download',
	'model.cancelDownload',
	'model.delete',
	'model.deletePair',
	'model.cancelPairDownload',
	'translation.restore',
	'translation.text.start',
	'translation.text.cancel',
	'ui.banner.show',
	'ui.banner.sync',
] as const satisfies readonly RequestType[];

const EXTENSION_CONTEXT_TYPES = [
	'catalog.languages',
	'catalog.pairStatuses',
	'translation.page.start',
	'translation.page.prepare',
	'translation.page.state',
	'translation.page.cancel',
	'translation.page.restore',
	'translation.page.download',
	'translation.page.downloadStatus',
	'translation.page.cancelDownload',
] as const satisfies readonly RequestType[];

const CONTENT_ONLY_TYPES = [
	'translation.start',
	'translation.cancel',
	'translation.page.hello',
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
	it.each([...INTERNAL_ONLY_TYPES])('restricts %s to internal senders', (type) => {
		const policy = createBackgroundSenderPolicy();
		const entry = policy[type];

		expect(entry).toBeDefined();
		expect(entry!(internalSender())).toBe(true);
		expect(entry!(contentScriptSender())).toBe(false);
		expect(entry!(undefined)).toBe(false);
	});

	it.each([...CONTENT_ONLY_TYPES])('restricts %s to content script senders', (type) => {
		const policy = createBackgroundSenderPolicy();
		const entry = policy[type];

		expect(entry).toBeDefined();
		expect(entry!(contentScriptSender())).toBe(true);
		expect(entry!(internalSender())).toBe(false);
		expect(entry!(undefined)).toBe(false);
	});

	it('denies a tab-hosted extension iframe for content-script-only types', () => {
		const policy = createBackgroundSenderPolicy();
		const extensionOrigin = new URL(browser.runtime.getURL('/offscreen.html')).origin;
		const iframeSender: RequestSender = {
			extensionId: browser.runtime.id,
			origin: extensionOrigin,
			url: `${extensionOrigin}/popup.html`,
			tabId: 7,
			frameId: 1,
		};

		expect(policy['translation.start']!(iframeSender)).toBe(false);
	});

	it.each([...PUBLIC_TYPES])('allows any sender for %s', (type) => {
		expect(createBackgroundSenderPolicy()[type]).toBe(allowAnySender);
	});

	it.each([...EXTENSION_CONTEXT_TYPES])('allows internal and content senders for %s', (type) => {
		const entry = createBackgroundSenderPolicy()[type];

		expect(entry).toBeDefined();
		expect(entry!(internalSender())).toBe(true);
		expect(entry!(contentScriptSender())).toBe(true);
		expect(entry!(undefined)).toBe(false);
	});

	it('leaves the background-to-content banner requests without an inbound policy', () => {
		const policy = createBackgroundSenderPolicy();

		expect(policy['ui.banner.reveal']).toBeUndefined();
		expect(policy['ui.banner.teardown']).toBeUndefined();
	});
});

type MatrixSenderKind = 'extension page' | 'content script';

const MATRIX_CASES: ReadonlyArray<readonly [RequestType, MatrixSenderKind]> = [
	...INTERNAL_ONLY_TYPES.map((type) => [type, 'content script'] as const),
	...EXTENSION_CONTEXT_TYPES.map((type) => [type, 'content script'] as const),
	...CONTENT_ONLY_TYPES.map((type) => [type, 'content script'] as const),
	...PUBLIC_TYPES.map((type) => [type, 'content script'] as const),
	...INTERNAL_ONLY_TYPES.map((type) => [type, 'extension page'] as const),
	...EXTENSION_CONTEXT_TYPES.map((type) => [type, 'extension page'] as const),
	...CONTENT_ONLY_TYPES.map((type) => [type, 'extension page'] as const),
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
	'model.deletePair': { sourceLanguage: 'en', targetLanguage: 'es' },
	'model.cancelPairDownload': { sourceLanguage: 'en', targetLanguage: 'es' },
	'model.operation.status': { operationId: 'op-1' },
	'translation.start': {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		segmentId: 'seg-1',
		format: 'text',
		generation: 0,
		text: 'Hello',
	},
	'translation.cancel': { targetRequestId: 'req-1' },
	'translation.text.start': {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		text: 'Hello',
	},
	'translation.text.cancel': { targetRequestId: 'req-1' },
	'translation.restore': { tabId: 1 },
	'translation.resolveSource': { tabId: 1 },
	'translation.startPage': {
		tabId: 1,
		state: {
			state: 'translating',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
			hasAppliedContent: false,
			hasRestorationConflicts: false,
			error: null,
		},
	},
	'translation.stateQuery': { tabId: 1 },
	'translation.stopPage': { tabId: 1 },
	'translation.page.start': { sourceLanguage: 'en', targetLanguage: 'es' },
	'translation.page.prepare': { sourceLanguage: 'en', targetLanguage: 'es' },
	'translation.page.state': {},
	'translation.page.cancel': {},
	'translation.page.restore': {},
	'translation.page.download': { sourceLanguage: 'en', targetLanguage: 'es' },
	'translation.page.downloadStatus': {
		sourceLanguage: 'en',
		targetLanguage: 'es',
		operationIds: ['op-1'],
	},
	'translation.page.cancelDownload': { sourceLanguage: 'en', targetLanguage: 'es' },
	'translation.page.hello': { sessionId: 'session-1' },
	'ui.banner.show': {},
	'ui.banner.sync': {},
	'ui.banner.reveal': { tabId: 1 },
	'ui.banner.teardown': { tabId: 1 },
	'catalog.languages': {},
	'catalog.pairStatuses': {},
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
	'model.deletePair': { deletedModelIds: ['en-es'], keptModelIds: [], failedModelIds: [] },
	'model.cancelPairDownload': { cancelledModelIds: ['en-es'] },
	'model.operation.status': {
		operationId: 'op-1',
		modelId: 'en-es',
		status: 'downloading',
		downloadedBytes: 1024,
		totalBytes: 4096,
	},
	'translation.start': {
		translatedText: 'Hola',
		sourceLanguage: 'en',
		targetLanguage: 'es',
		route: { languages: ['en', 'es'], modelIds: ['en-es'] },
	},
	'translation.cancel': { cancelled: true },
	'translation.text.start': {
		translatedText: 'Hola',
		sourceLanguage: 'en',
		targetLanguage: 'es',
		route: { languages: ['en', 'es'], modelIds: ['en-es'] },
	},
	'translation.text.cancel': { cancelled: true },
	'translation.restore': { restored: true },
	'translation.resolveSource': { sourceLanguage: 'en' },
	'translation.startPage': {
		state: {
			state: 'translating',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
			hasAppliedContent: false,
			hasRestorationConflicts: false,
			error: null,
		},
	},
	'translation.stateQuery': {
		state: {
			state: 'translating',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
			hasAppliedContent: false,
			hasRestorationConflicts: false,
			error: null,
		},
	},
	'translation.stopPage': { stopped: true },
	'translation.page.start': {
		started: true,
		state: {
			state: 'translating',
			sourceLanguage: 'en',
			targetLanguage: 'es',
			counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
			hasAppliedContent: false,
			hasRestorationConflicts: false,
			error: null,
		},
		tabId: 7,
	},
	'translation.page.prepare': { sourceLanguage: 'en', tabId: 7 },
	'translation.page.state': { state: null, tabId: 7 },
	'translation.page.cancel': { stopped: true, tabId: 7 },
	'translation.page.restore': { restored: true, tabId: 7 },
	'translation.page.download': {
		models: [{ modelId: 'en-es', operationId: 'op-1' }],
		tabId: 7,
	},
	'translation.page.downloadStatus': {
		operations: [{ modelId: 'en-es', operationId: 'op-1', status: 'completed' }],
		tabId: 7,
	},
	'translation.page.cancelDownload': { cancelled: true },
	'translation.page.hello': { registered: true },
	'ui.banner.show': { shown: true, tabId: 7 },
	'ui.banner.sync': { synced: 1 },
	'catalog.languages': {
		languages: ['en', 'es'],
		pairs: [{ sourceLanguage: 'en', targetLanguage: 'es' }],
	},
	'catalog.pairStatuses': {
		statuses: [{ sourceLanguage: 'en', targetLanguage: 'es', ready: true, status: 'installed' }],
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
		const denied =
			(senderKind === 'content script' && INTERNAL_ONLY_TYPES.includes(type as never)) ||
			(senderKind === 'extension page' && CONTENT_ONLY_TYPES.includes(type as never));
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
