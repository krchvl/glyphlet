import { describe, expect, it, vi } from 'vitest';

import { createMessageRouter } from '@/background/message-router';
import { createPageTranslationHandlerRegistration } from './register-page-translation-handlers';
import { createModelCatalog } from '@/models/catalog';
import { createTestCatalogRaw, createTestModelRaw } from '@/models/testing';
import { createMemoryBus } from '@/shared/transport/testing';
import { createTransport } from '@/shared/transport';
import { PROTOCOL_VERSION, createSuccessResult } from '@/shared/messaging/protocol';
import { createBackgroundSenderPolicy } from '@/background/sender-policy';
import type { DocumentSessionRegistry } from '@/background/ui/document-session-registry';

type SentMessage = { type: string; payload: Record<string, unknown> };

function createSessionRegistry(status: 'ok' | 'unknown' | 'stale' = 'ok'): DocumentSessionRegistry {
	return {
		ready: vi.fn(async () => undefined),
		register: vi.fn(async () => undefined),
		check: vi.fn(async () => status),
		get: vi.fn(async () => undefined),
		clearFrame: vi.fn(async () => undefined),
		clearTab: vi.fn(async () => undefined),
		clearAll: vi.fn(async () => undefined),
	};
}

function snapshot() {
	return {
		state: 'translating' as const,
		sourceLanguage: 'en',
		targetLanguage: 'es',
		counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
		hasAppliedContent: false,
		hasRestorationConflicts: false,
		error: null,
	};
}

function createHarness(
	overrides: {
		tabIds?: Array<number | null>;
		modelStatus?: Record<string, { available: boolean; status: string; operationId?: string }>;
		responses?: Record<string, unknown>;
		failInjection?: boolean;
		errorResponses?: Record<string, { code: string; message: string; retryable?: boolean }>;
		senderKind?: 'internal' | 'content';
		sessionStatus?: 'ok' | 'unknown' | 'stale';
		senderFrameId?: number;
		models?: Array<{ id: string; sourceLanguage: string; targetLanguage: string }>;
		dictionaryFingerprint?: string;
		dictionaryFingerprintUnavailable?: boolean;
	} = {},
) {
	const catalog = createModelCatalog(
		createTestCatalogRaw({
			models: (
				overrides.models ?? [
					{ id: 'en-es', sourceLanguage: 'en', targetLanguage: 'es' },
					{ id: 'en-de', sourceLanguage: 'en', targetLanguage: 'de' },
					{ id: 'de-en', sourceLanguage: 'de', targetLanguage: 'en' },
				]
			).map((model) => createTestModelRaw(model)),
		}),
	);

	if (!catalog.success) {
		throw new Error(catalog.error.message);
	}

	const tabIds = [...(overrides.tabIds ?? [7])];
	const sent: SentMessage[] = [];
	const injected: number[] = [];

	const sendMessage = vi.fn(async (_tabId: number, message: unknown) => {
		const request = message as {
			type: string;
			requestId: string;
			payload: Record<string, unknown>;
		};
		sent.push({ type: request.type, payload: request.payload });

		const scriptedError = overrides.errorResponses?.[request.type];

		if (scriptedError) {
			return {
				protocolVersion: PROTOCOL_VERSION,
				type: 'response',
				requestId: request.requestId,
				payload: { success: false, error: scriptedError },
			};
		}

		const data =
			overrides.responses?.[request.type] ??
			(request.type === 'translation.resolveSource'
				? { sourceLanguage: 'en' }
				: request.type === 'translation.startPage'
					? { state: snapshot() }
					: request.type === 'translation.stateQuery'
						? { state: snapshot() }
						: request.type === 'translation.stopPage'
							? { stopped: true }
							: request.type === 'translation.restore'
								? { restored: true }
								: undefined);

		return {
			protocolVersion: PROTOCOL_VERSION,
			type: 'response',
			requestId: request.requestId,
			payload: createSuccessResult(data),
		};
	});

	const bus = createMemoryBus();
	const router = createMessageRouter({
		channel: bus.connect(),
		senderPolicy: createBackgroundSenderPolicy(),
	});
	const sessions = createSessionRegistry(overrides.sessionStatus ?? 'ok');
	const modelManager = {
		checkModel: vi.fn(async (modelId: string) => {
			const status = overrides.modelStatus?.[modelId] ?? { available: true, status: 'installed' };

			return { modelId, ...status };
		}),
		download: vi.fn(async (modelId: string) => ({
			operationId: `op-${modelId}`,
			status: 'accepted' as const,
		})),
		getOperationStatus: vi.fn(async (operationId: string) => ({
			operationId,
			modelId: 'en-es',
			status: 'completed' as const,
			downloadedBytes: 1,
		})),
	} as unknown as Parameters<typeof createPageTranslationHandlerRegistration>[0]['modelManager'];

	const pairOperations = {
		deletePairModels: vi.fn(async () => ({
			deletedModelIds: [],
			keptModelIds: [],
			failedModelIds: [],
			affectedPairs: [],
		})),
		cancelPairDownload: vi.fn(async () => ({ cancelledModelIds: ['en-es'] })),
	};

	createPageTranslationHandlerRegistration({
		catalog: catalog.data,
		modelManager,
		dictionaryFingerprint: async () => {
			if (overrides.dictionaryFingerprintUnavailable) {
				throw new Error('The dictionary store is unavailable.');
			}

			return overrides.dictionaryFingerprint ?? 'none';
		},
		pairOperations,
		resolveActiveTab: async () => {
			const next = tabIds.length > 1 ? tabIds.shift() : tabIds[0];

			return { tabId: next ?? null };
		},
		injectContentScripts: async (tabId) => {
			if (overrides.failInjection) {
				throw new Error('Injection failed.');
			}

			injected.push(tabId);
		},
		sendMessage: sendMessage as never,
		sessions,
	})(router);

	const client = createTransport(
		bus.connect({
			sender:
				overrides.senderKind === 'content'
					? {
							extensionId: browser.runtime.id,
							origin: 'https://page.example',
							url: 'https://page.example/article',
							tabId: 7,
							frameId: overrides.senderFrameId ?? 0,
						}
					: {
							extensionId: browser.runtime.id,
							url: `${new URL(browser.runtime.getURL('/background.js')).origin}/background.js`,
						},
		}),
	);

	return { client, sent, injected, modelManager, pairOperations, sessions };
}

describe('createPageTranslationHandlerRegistration', () => {
	it('starts a page translation with the resolved explicit source', async () => {
		const harness = createHarness();

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(result).toMatchObject({ started: true, tabId: 7 });
		expect(harness.injected).toEqual([7]);
		expect(harness.sent).toEqual([
			{
				type: 'translation.startPage',
				payload: {
					tabId: 7,
					frameId: 0,
					sourceLanguage: 'en',
					targetLanguage: 'es',
					dictionaryFingerprint: 'none',
				},
			},
		]);
	});

	it('starts the page against the dictionary version the service will translate with', async () => {
		const harness = createHarness({ dictionaryFingerprint: 'a1b2c3d4e5f60718' });

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(result).toMatchObject({ started: true });
		expect(harness.sent[0]!.payload.dictionaryFingerprint).toBe('a1b2c3d4e5f60718');
	});

	it('still starts the page when the dictionary layer cannot report a version', async () => {
		const harness = createHarness({ dictionaryFingerprintUnavailable: true });

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(result).toMatchObject({ started: true, tabId: 7 });
		expect(harness.sent).toEqual([
			{
				type: 'translation.startPage',
				payload: { tabId: 7, frameId: 0, sourceLanguage: 'en', targetLanguage: 'es' },
			},
		]);
	});

	it('resolves auto through the page before the preflight', async () => {
		const harness = createHarness();

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'auto',
			targetLanguage: 'es',
		});

		expect(result).toMatchObject({ started: true, tabId: 7 });
		expect(harness.sent.map((message) => message.type)).toEqual([
			'translation.resolveSource',
			'translation.startPage',
		]);
		expect(harness.sent[1]!.payload.sourceLanguage).toBe('en');
	});

	it('fails with SOURCE_LANGUAGE_UNDETECTED when auto resolves to null', async () => {
		const harness = createHarness({
			responses: { 'translation.resolveSource': { sourceLanguage: null } },
		});

		await expect(
			harness.client.send('translation.page.start', {
				sourceLanguage: 'auto',
				targetLanguage: 'es',
			}),
		).rejects.toMatchObject({ code: 'SOURCE_LANGUAGE_UNDETECTED' });
	});

	it('rejects the start when the tab navigated to a new document during the preflight', async () => {
		const harness = createHarness();

		vi.mocked(harness.sessions.get)
			.mockResolvedValueOnce({ sessionId: 'session-1' })
			.mockResolvedValueOnce({ sessionId: 'session-2' });

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			expectedTabId: 7,
		});

		expect(result).toMatchObject({ started: false, reason: 'tab-changed', tabId: 7 });
		expect(harness.sent.some((message) => message.type === 'translation.startPage')).toBe(false);
	});

	it('starts normally when the document session survives the preflight', async () => {
		const harness = createHarness();

		vi.mocked(harness.sessions.get)
			.mockResolvedValueOnce({ sessionId: 'session-1' })
			.mockResolvedValueOnce({ sessionId: 'session-1' });

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			expectedTabId: 7,
		});

		expect(result).toMatchObject({ started: true, tabId: 7 });
	});

	it('sends the recheck-verified session id instead of a later registry read', async () => {
		const harness = createHarness();

		vi.mocked(harness.sessions.get)
			.mockResolvedValueOnce({ sessionId: 'session-1' })
			.mockResolvedValueOnce({ sessionId: 'session-1' })
			.mockResolvedValueOnce({ sessionId: 'session-2' });

		await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			expectedTabId: 7,
		});

		const startPage = harness.sent.find((message) => message.type === 'translation.startPage');

		expect(startPage?.payload.sessionId).toBe('session-1');
	});

	it('resolves the declared tag script- and region-aware before the preflight', async () => {
		const cases = [
			{
				declared: 'zh-Hant',
				expected: 'zh-hant',
				models: [{ id: 'zh-hant-en', sourceLanguage: 'zh-hant', targetLanguage: 'en' }],
			},
			{
				declared: 'zh-Hant-TW',
				expected: 'zh-hant',
				models: [{ id: 'zh-hant-en', sourceLanguage: 'zh-hant', targetLanguage: 'en' }],
			},
			{
				declared: 'zh-CN',
				expected: 'zh-hans',
				models: [{ id: 'zh-hans-en', sourceLanguage: 'zh-hans', targetLanguage: 'en' }],
			},
			{ declared: 'de-DE', expected: 'de', models: undefined },
		];

		for (const testCase of cases) {
			const harness = createHarness({
				models: testCase.models,
				responses: { 'translation.resolveSource': { sourceLanguage: testCase.declared } },
			});

			const result = await harness.client.send('translation.page.start', {
				sourceLanguage: 'auto',
				targetLanguage: 'en',
			});

			expect(result).toMatchObject({ started: true, tabId: 7 });
			expect(harness.sent[1]!.payload.sourceLanguage).toBe(testCase.expected);
		}
	});

	it('refuses a bare ambiguous declared language instead of guessing the script', async () => {
		const harness = createHarness({
			models: [
				{ id: 'zh-hans-en', sourceLanguage: 'zh-hans', targetLanguage: 'en' },
				{ id: 'zh-hant-en', sourceLanguage: 'zh-hant', targetLanguage: 'en' },
			],
			responses: { 'translation.resolveSource': { sourceLanguage: 'zh' } },
		});

		await expect(
			harness.client.send('translation.page.start', {
				sourceLanguage: 'auto',
				targetLanguage: 'en',
			}),
		).rejects.toMatchObject({ code: 'SOURCE_LANGUAGE_UNDETECTED' });
	});

	it('reports missing models instead of starting the translation', async () => {
		const harness = createHarness({
			modelStatus: { 'en-es': { available: false, status: 'not_installed' } },
		});

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(result).toMatchObject({
			started: false,
			missingModels: [{ modelId: 'en-es', status: 'not_installed' }],
			tabId: 7,
		});
		expect(harness.sent).toHaveLength(0);
	});

	it('uses a ready pivot route when the direct model is missing', async () => {
		const harness = createHarness({
			models: [
				{ id: 'en-es', sourceLanguage: 'en', targetLanguage: 'es' },
				{ id: 'en-fr', sourceLanguage: 'en', targetLanguage: 'fr' },
				{ id: 'fr-es', sourceLanguage: 'fr', targetLanguage: 'es' },
			],
			modelStatus: {
				'en-es': { available: false, status: 'not_installed' },
				'en-fr': { available: true, status: 'installed' },
				'fr-es': { available: true, status: 'installed' },
			},
		});

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(result).toMatchObject({ started: true, tabId: 7 });
		expect(harness.sent.map((message) => message.type)).toContain('translation.startPage');
	});

	it('reports both models of a pivot route that needs downloading', async () => {
		const harness = createHarness({
			models: [
				{ id: 'uk-en', sourceLanguage: 'uk', targetLanguage: 'en' },
				{ id: 'en-es', sourceLanguage: 'en', targetLanguage: 'es' },
			],
			modelStatus: {
				'uk-en': { available: false, status: 'not_installed' },
				'en-es': { available: false, status: 'not_installed' },
			},
		});

		const result = await harness.client.send('translation.page.prepare', {
			sourceLanguage: 'uk',
			targetLanguage: 'es',
		});

		expect(result).toEqual({
			sourceLanguage: 'uk',
			missingModels: [
				{ modelId: 'uk-en', status: 'not_installed' },
				{ modelId: 'en-es', status: 'not_installed' },
			],
			tabId: 7,
		});
	});

	it('rejects unsupported pairs and starts pivot-only pairs', async () => {
		const harness = createHarness();

		await expect(
			harness.client.send('translation.page.start', {
				sourceLanguage: 'en',
				targetLanguage: 'xx',
			}),
		).rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });

		await expect(
			harness.client.send('translation.page.start', {
				sourceLanguage: 'de',
				targetLanguage: 'es',
			}),
		).resolves.toMatchObject({ started: true, tabId: 7 });
		expect(harness.sent.map((message) => message.type)).toContain('translation.startPage');
	});

	it('reports a tab change instead of targeting a different tab', async () => {
		const harness = createHarness();

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			expectedTabId: 8,
		});

		expect(result).toMatchObject({ started: false, reason: 'tab-changed', tabId: 7 });
		expect(harness.sent).toHaveLength(0);
	});

	it('re-checks the active tab right before starting', async () => {
		const harness = createHarness({ tabIds: [7, 9] });

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(result).toMatchObject({ started: false, reason: 'tab-changed', tabId: 9 });
		expect(harness.sent).toHaveLength(0);
	});

	it('reports no-tab without touching the content script', async () => {
		const harness = createHarness({ tabIds: [null] });

		await expect(harness.client.send('translation.page.state', {})).resolves.toEqual({
			state: null,
			tabId: null,
		});
		expect(harness.injected).toHaveLength(0);
	});

	it('reports a null page state when the content script cannot be injected', async () => {
		const harness = createHarness({ failInjection: true });

		await expect(harness.client.send('translation.page.state', {})).resolves.toEqual({
			state: null,
			tabId: 7,
		});
	});

	it('reports a null state when the tab has no content receiver', async () => {
		const harness = createHarness({
			errorResponses: {
				'translation.stateQuery': {
					code: 'TRANSPORT_ERROR',
					message:
						'Message delivery failed: Could not establish connection. Receiving end does not exist.',
					retryable: true,
				},
			},
		});

		await expect(harness.client.send('translation.page.state', {})).resolves.toEqual({
			state: null,
			tabId: 7,
		});
	});

	it('surfaces a stale document session from the state query instead of masking it', async () => {
		const harness = createHarness({
			errorResponses: {
				'translation.stateQuery': {
					code: 'STALE_DOCUMENT_SESSION',
					message: 'The document session is no longer current.',
					retryable: false,
				},
			},
		});

		await expect(harness.client.send('translation.page.state', {})).rejects.toMatchObject({
			code: 'STALE_DOCUMENT_SESSION',
		});
	});

	it('prepares without starting anything', async () => {
		const harness = createHarness();

		const result = await harness.client.send('translation.page.prepare', {
			sourceLanguage: 'auto',
			targetLanguage: 'es',
		});

		expect(result).toEqual({ sourceLanguage: 'en', missingModels: [], tabId: 7 });
		expect(harness.sent.map((message) => message.type)).toEqual(['translation.resolveSource']);
	});

	it('forwards cancel and restore to the addressed tab', async () => {
		const harness = createHarness();

		await expect(harness.client.send('translation.page.cancel', {})).resolves.toEqual({
			stopped: true,
			tabId: 7,
		});
		await expect(harness.client.send('translation.page.restore', {})).resolves.toEqual({
			restored: true,
			tabId: 7,
		});
	});

	it('addresses a content sender own tab instead of the active tab', async () => {
		const harness = createHarness({ senderKind: 'content', tabIds: [99] });

		const result = await harness.client.send('translation.page.start', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			sessionId: 'session-1',
		});

		expect(result).toMatchObject({ started: true, tabId: 7 });
		expect(harness.injected).toEqual([7]);
		expect(harness.sent).toEqual([
			{
				type: 'translation.startPage',
				payload: {
					tabId: 7,
					frameId: 0,
					sourceLanguage: 'en',
					targetLanguage: 'es',
					sessionId: 'session-1',
					dictionaryFingerprint: 'none',
				},
			},
		]);
	});

	it('rejects stale document sessions and non-top-frame content senders', async () => {
		const stale = createHarness({ senderKind: 'content', sessionStatus: 'stale' });

		await expect(
			stale.client.send('translation.page.start', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sessionId: 'session-1',
			}),
		).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
		expect(stale.injected).toEqual([]);

		const subframe = createHarness({ senderKind: 'content', senderFrameId: 1 });

		await expect(
			subframe.client.send('translation.page.start', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sessionId: 'session-1',
			}),
		).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
	});

	it('registers document sessions only from content scripts', async () => {
		const content = createHarness({ senderKind: 'content' });

		await expect(
			content.client.send('translation.page.hello', { sessionId: 'session-1' }),
		).resolves.toEqual({ registered: true });
		expect(content.sessions.register).toHaveBeenCalledWith(7, { sessionId: 'session-1' }, 0);

		const internal = createHarness();

		await expect(
			internal.client.send('translation.page.hello', { sessionId: 'session-1' }),
		).rejects.toMatchObject({ code: 'TRANSPORT_ERROR' });
	});

	it('registers children independently and rejects stale frame synchronization', async () => {
		const child = createHarness({ senderKind: 'content', senderFrameId: 3 });
		await expect(
			child.client.send('translation.page.hello', { sessionId: 'child' }),
		).resolves.toEqual({ registered: true });
		expect(child.sessions.register).toHaveBeenCalledWith(7, { sessionId: 'child' }, 3);
		vi.mocked(child.sessions.check).mockResolvedValue('stale');
		await expect(
			child.client.send('translation.page.frames.sync', { sessionId: 'old-child' }),
		).rejects.toMatchObject({ code: 'STALE_DOCUMENT_SESSION' });
		await expect(
			child.client.send('translation.page.state', { sessionId: 'child' }),
		).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
		await expect(
			child.client.send('translation.page.restore', { sessionId: 'child' }),
		).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
		await expect(
			child.client.send('translation.page.cancel', { sessionId: 'child' }),
		).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
	});

	it('starts downloads for the requested pair and reports their status', async () => {
		const harness = createHarness({
			modelStatus: { 'en-es': { available: false, status: 'not_installed' } },
		});

		await expect(
			harness.client.send('translation.page.download', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
			}),
		).resolves.toEqual({
			models: [{ modelId: 'en-es', operationId: 'op-en-es' }],
			tabId: 7,
		});
		expect(harness.modelManager.download).toHaveBeenCalledWith('en-es', 'page:7');

		await expect(
			harness.client.send('translation.page.downloadStatus', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				operationIds: ['op-en-es'],
			}),
		).resolves.toEqual({
			operations: [
				{
					modelId: 'en-es',
					operationId: 'op-en-es',
					status: 'completed',
				},
			],
			tabId: 7,
		});
	});

	it('registers the page consumer even when another consumer already downloads the model', async () => {
		const harness = createHarness({
			modelStatus: {
				'en-es': { available: false, status: 'downloading', operationId: 'op-en-es' },
			},
		});

		await harness.client.send('translation.page.download', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
		});

		expect(harness.modelManager.download).toHaveBeenCalledWith('en-es', 'page:7');
	});

	it('registers a page as a consumer when it joins an active download', async () => {
		const harness = createHarness({ senderKind: 'content' });
		vi.mocked(harness.modelManager.checkModel).mockResolvedValue({
			modelId: 'en-es',
			available: false,
			status: 'downloading',
			operationId: 'existing-operation',
		});
		vi.mocked(harness.modelManager.download).mockResolvedValue({
			operationId: 'existing-operation',
			status: 'accepted',
		});

		await expect(
			harness.client.send('translation.page.download', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				sessionId: 'session-7',
			}),
		).resolves.toEqual({
			models: [{ modelId: 'en-es', operationId: 'existing-operation' }],
			tabId: 7,
		});
		expect(harness.modelManager.download).toHaveBeenCalledWith('en-es', 'page:7');
	});

	it('accepts download status for a model of any route candidate', async () => {
		const harness = createHarness({
			models: [
				{ id: 'en-es', sourceLanguage: 'en', targetLanguage: 'es' },
				{ id: 'en-fr', sourceLanguage: 'en', targetLanguage: 'fr' },
				{ id: 'fr-es', sourceLanguage: 'fr', targetLanguage: 'es' },
			],
		});
		vi.mocked(harness.modelManager.getOperationStatus).mockResolvedValueOnce({
			operationId: 'op-en-fr',
			modelId: 'en-fr',
			status: 'completed',
			downloadedBytes: 1,
		});

		await expect(
			harness.client.send('translation.page.downloadStatus', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
				operationIds: ['op-en-fr'],
			}),
		).resolves.toEqual({
			operations: [{ modelId: 'en-fr', operationId: 'op-en-fr', status: 'completed' }],
			tabId: 7,
		});
	});

	it('cancels the page download for the sending tab only', async () => {
		const harness = createHarness();

		await expect(
			harness.client.send('translation.page.cancelDownload', {
				sourceLanguage: 'en',
				targetLanguage: 'es',
			}),
		).resolves.toEqual({ cancelled: true });

		expect(harness.pairOperations.cancelPairDownload).toHaveBeenCalledWith('en', 'es', 'page:7');
	});
});
