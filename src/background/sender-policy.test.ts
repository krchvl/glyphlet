import { describe, expect, it, vi } from 'vitest';

import { createMessageRouter } from './message-router';
import { allowAnySender, createBackgroundSenderPolicy } from './sender-policy';
import { createTransport } from '@/shared/transport';
import { REQUEST_TYPES } from '@/shared/messaging';
import type { RequestSender } from '@/shared/transport';
import { createMemoryBus } from '@/shared/transport/testing';
import type { RequestType } from '@/shared/messaging';

const testPageControl = {
	sessionId: 'session-1',
	origin: 'https://example.com',
	declaredLanguage: 'en',
	sourceLanguage: 'en',
	targetLanguage: 'es',
	phase: 'ready' as const,
	message: null,
	autoEligible: true,
	autoTranslate: false,
	revoked: false,
	snapshot: {
		state: 'idle' as const,
		sourceLanguage: null,
		targetLanguage: null,
		counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
		hasAppliedContent: false,
		hasRestorationConflicts: false,
		error: null,
	},
};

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
	'dictionary.rule.list',
	'dictionary.rule.save',
	'dictionary.rule.delete',
	'dictionary.set.toggle',
	'dictionary.user.list',
	'dictionary.user.create',
	'dictionary.user.delete',
	'dictionary.user.toggle',
	'dictionary.user.word.add',
	'dictionary.user.word.update',
	'dictionary.user.word.delete',
	'translation.page.controlState',
	'translation.page.control',
	'ui.page.sync',
	'elementRule.list',
	'elementRule.sites',
	'elementRule.save',
	'elementRule.toggle',
	'elementRule.remove',
	'ui.elementPicker.start',
	'ui.elementPicker.stop',
	'ui.elementRule.preview',
] as const satisfies readonly RequestType[];

const EXTENSION_CONTEXT_TYPES = [
	'catalog.languages',
	'catalog.pairStatuses',
	'catalog.modelInfo',
	'dictionary.state',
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
	'translation.page.frames.sync',
	'elementPicker.capture',
] as const satisfies readonly RequestType[];

const PUBLIC_TYPES = [
	'model.check',
	'model.operation.status',
] as const satisfies readonly RequestType[];

// Requests the background is never on the answering side of: the ones it pushes outward, and the
// ones only the engine runtime serves. Anything else has to appear in one of the four groups above,
// because an omitted policy entry fails closed and would silently refuse a working screen.
const NOT_INBOUND_AT_BACKGROUND = [
	'translation.resolveSource',
	'translation.startPage',
	'translation.stateQuery',
	'translation.stopPage',
	'translation.page.runtimeControlState',
	'translation.page.runtimeControl',
	'ui.page.teardown',
	'elementPicker.run',
	'elementRule.preview',
	'engine.loadModel',
	'engine.unloadModel',
	'engine.translate',
	'engine.cancelTranslation',
	'zstd.push',
	'zstd.close',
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

	it.each([...NOT_INBOUND_AT_BACKGROUND])('leaves %s without a background policy', (type) => {
		expect(createBackgroundSenderPolicy()[type]).toBeUndefined();
	});

	it('classifies every request type as answered or not inbound', () => {
		const exempt = new Set<string>(NOT_INBOUND_AT_BACKGROUND);
		const unclassified = REQUEST_TYPES.filter(
			(type) =>
				!exempt.has(type) &&
				!INTERNAL_ONLY_TYPES.includes(type as never) &&
				!EXTENSION_CONTEXT_TYPES.includes(type as never) &&
				!CONTENT_ONLY_TYPES.includes(type as never) &&
				!PUBLIC_TYPES.includes(type as never),
		);

		// Each group above is asserted to hold a real policy entry, so an unclassified type is one
		// that would reach the router and be refused by the fail-closed default unnoticed.
		expect(unclassified).toEqual([]);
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
	'translation.page.frames.sync': { sessionId: 'session-1' },
	'translation.page.controlState': {},
	'translation.page.control': { action: 'cancel', expectedTabId: 1, sessionId: 'session-1' },
	'translation.page.runtimeControlState': { tabId: 1, sessionId: 'session-1' },
	'translation.page.runtimeControl': { action: 'cancel', tabId: 1, sessionId: 'session-1' },
	'ui.page.sync': {},
	'ui.page.teardown': { tabId: 1 },
	'elementRule.list': { origin: 'https://page.example' },
	'elementRule.sites': {},
	'elementRule.save': {
		origin: 'https://page.example',
		selector: 'nav',
		label: 'Navigation · nav',
	},
	'elementRule.toggle': { origin: 'https://page.example', id: 'rule-1', enabled: false },
	'elementRule.remove': { origin: 'https://page.example', id: 'rule-1' },
	'ui.elementPicker.start': { expectedTabId: 7, sessionId: 'session-1' },
	'ui.elementPicker.stop': { expectedTabId: 7, sessionId: 'session-1' },
	'ui.elementRule.preview': { expectedTabId: 7, sessionId: 'session-1', selector: 'nav' },
	'elementPicker.run': { tabId: 7, sessionId: 'session-1', action: 'start' },
	'elementRule.preview': { tabId: 7, sessionId: 'session-1', selector: 'nav' },
	'elementPicker.capture': {
		sessionId: 'session-1',
		selector: 'nav',
		label: 'Navigation · nav',
		matches: 1,
	},
	'catalog.languages': {},
	'catalog.pairStatuses': {},
	'catalog.modelInfo': { modelId: 'en-es' },
	'dictionary.state': {},
	'dictionary.rule.list': { sourceLanguage: 'en', targetLanguage: 'ru' },
	'dictionary.rule.save': {
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		source: 'Skip',
		target: 'Пропустить',
	},
	'dictionary.rule.delete': { sourceLanguage: 'en', targetLanguage: 'ru', id: 'user-1' },
	'dictionary.set.toggle': { setId: 'glyphlet.en-ru.ui-phrases', enabled: false },
	'dictionary.user.list': {},
	'dictionary.user.create': {
		name: 'Product names',
		sourceLanguage: 'en',
		targetLanguage: 'ru',
	},
	'dictionary.user.delete': { id: 'dict-1' },
	'dictionary.user.toggle': { id: 'dict-1', enabled: false },
	'dictionary.user.word.add': { dictionaryId: 'dict-1', source: 'Glyphlet', target: 'Глифлет' },
	'dictionary.user.word.update': {
		dictionaryId: 'dict-1',
		id: 'word-1',
		source: 'Glyphlet',
		target: 'Глифлет App',
	},
	'dictionary.user.word.delete': { dictionaryId: 'dict-1', id: 'word-1' },
	'zstd.push': { operationId: 'op-1', chunk: 'AAAA', offset: 0, isLast: false },
	'zstd.close': { operationId: 'op-1' },
};

const DICTIONARY_STATE_FIXTURE = {
	fingerprint: '0000000000000000',
	builtinDigest: '0000000000000000',
	revision: 0,
	ruleCount: 0,
	pairCount: 0,
	mapperId: 'sentence-spans',
	canMapPartial: false,
};

const DICTIONARY_SET_FIXTURE = {
	id: 'glyphlet.en-ru.ui-phrases',
	name: 'Glyphlet Surfing',
	version: '1',
	sourceLanguage: 'en',
	targetLanguage: 'ru',
	entryCount: 41,
	enabled: true,
};

const DICTIONARY_RULE_FIXTURE = {
	id: 'user-1',
	sourceLanguage: 'en',
	targetLanguage: 'ru',
	source: 'Skip',
	target: 'Пропустить',
	enabled: true,
	suppressed: false,
	dictionaryId: null,
	overridesBuiltin: true,
};

const ELEMENT_RULE_RESULT_FIXTURE = {
	id: 'rule-1',
	selector: 'nav',
	label: 'Navigation · nav',
	enabled: true,
	createdAt: 1_700_000_000_000,
};

const HANDLER_RESULTS: Partial<{ [T in RequestType]: unknown }> = {
	'elementRule.sites': { sites: [] },
	'elementRule.list': {
		origin: 'https://page.example',
		rules: [ELEMENT_RULE_RESULT_FIXTURE],
	},
	'elementRule.save': {
		origin: 'https://page.example',
		rule: ELEMENT_RULE_RESULT_FIXTURE,
		rules: [ELEMENT_RULE_RESULT_FIXTURE],
	},
	'elementRule.toggle': {
		origin: 'https://page.example',
		rules: [ELEMENT_RULE_RESULT_FIXTURE],
	},
	'elementRule.remove': { origin: 'https://page.example', rules: [] },
	'ui.elementPicker.start': { started: true },
	'ui.elementPicker.stop': { stopped: true },
	'ui.elementRule.preview': { previewing: true },
	'elementRule.preview': { previewing: true },
	'elementPicker.capture': {
		origin: 'https://page.example',
		rule: ELEMENT_RULE_RESULT_FIXTURE,
		rules: [ELEMENT_RULE_RESULT_FIXTURE],
	},
	'engine.initialize': { initialized: true, loadedModelIds: [] },
	'engine.dispose': { disposed: true },
	'engine.status': { status: 'ready', loadedModelIds: [] },
	'model.check': { modelId: 'en-es', available: true, status: 'installed' },
	'model.download': { operationId: 'op-1', status: 'accepted' },
	'model.cancelDownload': { cancelled: true },
	'model.delete': { modelId: 'en-es', deleted: true },
	'model.deletePair': {
		deletedModelIds: ['en-es'],
		keptModelIds: [],
		failedModelIds: [],
		affectedPairs: [],
	},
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
	'translation.page.frames.sync': { registered: true },
	'translation.page.controlState': { tabId: 1, control: null },
	'translation.page.control': { tabId: 1, control: null },
	'translation.page.runtimeControlState': { control: testPageControl },
	'translation.page.runtimeControl': { control: testPageControl },
	'ui.page.sync': { synced: 1 },
	'catalog.languages': {
		languages: ['en', 'es'],
		pairs: [{ sourceLanguage: 'en', targetLanguage: 'es' }],
	},
	'catalog.pairStatuses': {
		statuses: [
			{
				sourceLanguage: 'en',
				targetLanguage: 'es',
				ready: true,
				status: 'installed',
				modelIds: [],
			},
		],
	},
	'catalog.modelInfo': {
		id: 'en-es',
		revision: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b',
		name: 'English to Spanish',
		sourceLanguage: 'en',
		targetLanguage: 'es',
		architecture: 'base',
		upstreamVersion: '3.0',
		runtimeCompatibility: {
			modelFormatVersion: '3.0',
			gemmPrecision: 'int8shiftAlphaAll',
		},
		files: [],
		license: { spdxId: 'MPL-2.0', url: 'https://www.mozilla.org/MPL/2.0/' },
	},
	'dictionary.state': DICTIONARY_STATE_FIXTURE,
	'dictionary.rule.list': {
		sets: [DICTIONARY_SET_FIXTURE],
		words: [],
		rules: [DICTIONARY_RULE_FIXTURE],
		diagnostics: [],
		state: DICTIONARY_STATE_FIXTURE,
	},
	'dictionary.rule.save': { rule: DICTIONARY_RULE_FIXTURE, state: DICTIONARY_STATE_FIXTURE },
	'dictionary.rule.delete': { deleted: true, state: DICTIONARY_STATE_FIXTURE },
	'dictionary.set.toggle': {
		sets: [{ ...DICTIONARY_SET_FIXTURE, enabled: false }],
		state: DICTIONARY_STATE_FIXTURE,
	},
	'dictionary.user.list': { dictionaries: [], state: DICTIONARY_STATE_FIXTURE },
	'dictionary.user.create': {
		dictionary: {
			id: 'dict-1',
			name: 'Product names',
			enabled: true,
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			words: [],
		},
		state: DICTIONARY_STATE_FIXTURE,
	},
	'dictionary.user.delete': { deleted: true, state: DICTIONARY_STATE_FIXTURE },
	'dictionary.user.toggle': {
		dictionary: {
			id: 'dict-1',
			name: 'Product names',
			enabled: false,
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			words: [],
		},
		state: DICTIONARY_STATE_FIXTURE,
	},
	'dictionary.user.word.add': {
		dictionary: {
			id: 'dict-1',
			name: 'Product names',
			enabled: true,
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			words: [{ id: 'word-1', source: 'Glyphlet', target: 'Глифлет', enabled: true }],
		},
		state: DICTIONARY_STATE_FIXTURE,
	},
	'dictionary.user.word.update': {
		dictionary: {
			id: 'dict-1',
			name: 'Product names',
			enabled: true,
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			words: [{ id: 'word-1', source: 'Glyphlet', target: 'Глифлет App', enabled: true }],
		},
		state: DICTIONARY_STATE_FIXTURE,
	},
	'dictionary.user.word.delete': {
		dictionary: {
			id: 'dict-1',
			name: 'Product names',
			enabled: true,
			sourceLanguage: 'en',
			targetLanguage: 'ru',
			words: [],
		},
		state: DICTIONARY_STATE_FIXTURE,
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
