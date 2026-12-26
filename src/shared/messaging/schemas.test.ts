import { describe, expect, it } from 'vitest';

import { createProtocolError } from './protocol';
import { EVENT_TYPES, type EventPayload, type EventType } from './messages';
import {
	REQUEST_TYPES,
	type DictionaryBuiltinSetEntry,
	type DictionaryBuiltinWord,
	type DictionaryRuleEntry,
	type RequestPayload,
	type RequestType,
	type ResponseData,
} from './messages';
import {
	createErrorResult,
	createEventMessage,
	createRequestMessage,
	createResponseMessage,
	createSuccessResult,
} from './protocol';
import {
	validateEventMessage,
	validateProtocolError,
	validateRequestMessage,
	validateResponseData,
	validateResponseMessage,
} from './schemas';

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

const ELEMENT_RULE_FIXTURE = {
	id: 'rule-1',
	selector: 'nav',
	label: 'Navigation · nav',
	enabled: true,
	createdAt: 1_700_000_000_000,
};

const validRequestPayloads: { [T in RequestType]: RequestPayload<T> } = {
	'translation.start': {
		sourceLanguage: 'en',
		targetLanguage: 'de',
		segmentId: 'seg-1',
		format: 'text',
		generation: 0,
		text: 'Hello',
	},
	'translation.cancel': {
		targetRequestId: 'req-1',
		reason: 'user',
	},
	'translation.text.start': {
		sourceLanguage: 'en',
		targetLanguage: 'de',
		text: 'Hello',
	},
	'translation.text.cancel': {
		targetRequestId: 'req-1',
		reason: 'user',
	},
	'translation.restore': {
		tabId: 1,
		frameId: 0,
	},
	'translation.resolveSource': {
		tabId: 1,
	},
	'translation.startPage': {
		tabId: 1,
		sourceLanguage: 'en',
		targetLanguage: 'de',
	},
	'translation.stateQuery': {
		tabId: 1,
	},
	'translation.stopPage': {
		tabId: 1,
	},
	'translation.page.start': {
		sourceLanguage: 'auto',
		targetLanguage: 'de',
		sessionId: 'session-1',
	},
	'translation.page.prepare': {
		sourceLanguage: 'auto',
		targetLanguage: 'de',
		sessionId: 'session-1',
	},
	'translation.page.state': { sessionId: 'session-1' },
	'translation.page.cancel': { sessionId: 'session-1' },
	'translation.page.restore': { sessionId: 'session-1' },
	'translation.page.download': {
		sourceLanguage: 'en',
		targetLanguage: 'de',
		sessionId: 'session-1',
	},
	'translation.page.downloadStatus': {
		sourceLanguage: 'en',
		targetLanguage: 'de',
		operationIds: ['op-1'],
		sessionId: 'session-1',
	},
	'translation.page.cancelDownload': {
		sourceLanguage: 'en',
		targetLanguage: 'de',
	},
	'translation.page.hello': { sessionId: 'session-1' },
	'translation.page.frames.sync': { sessionId: 'session-1' },
	'translation.page.controlState': {},
	'translation.page.control': { action: 'cancel', expectedTabId: 1, sessionId: 'session-1' },
	'translation.page.runtimeControlState': { tabId: 1, sessionId: 'session-1' },
	'translation.page.runtimeControl': { action: 'cancel', tabId: 1, sessionId: 'session-1' },
	'ui.page.sync': {},
	'ui.page.teardown': { tabId: 1, frameId: 0 },
	'elementRule.list': { origin: 'https://example.com' },
	'elementRule.sites': {},
	'elementRule.save': {
		origin: 'https://example.com',
		selector: 'nav',
		label: 'Navigation · nav',
	},
	'elementRule.toggle': { origin: 'https://example.com', id: 'rule-1', enabled: false },
	'elementRule.remove': { origin: 'https://example.com', id: 'rule-1' },
	'ui.elementPicker.start': { expectedTabId: 1, sessionId: 'session-1' },
	'ui.elementPicker.stop': { expectedTabId: 1, sessionId: 'session-1' },
	'elementPicker.run': { tabId: 1, sessionId: 'session-1', action: 'start' },
	'ui.elementRule.preview': { expectedTabId: 1, sessionId: 'session-1', selector: 'nav' },
	'elementRule.preview': { tabId: 1, sessionId: 'session-1', selector: 'nav' },
	'elementPicker.capture': {
		sessionId: 'session-1',
		selector: 'nav',
		label: 'Navigation · nav',
		matches: 1,
	},
	'catalog.languages': {},
	'catalog.pairStatuses': {},
	'catalog.modelInfo': { modelId: 'en-de' },
	'dictionary.state': {},
	'dictionary.rule.list': { sourceLanguage: 'en', targetLanguage: 'ru' },
	'dictionary.rule.save': {
		id: 'user-1',
		sourceLanguage: 'en',
		targetLanguage: 'ru',
		source: 'Skip',
		target: 'Пропустить',
		enabled: true,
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
	'model.check': {
		modelId: 'deen',
	},
	'model.download': {
		modelId: 'deen',
		consumerId: 'page:1',
	},
	'model.cancelDownload': {
		operationId: 'op-1',
	},
	'model.delete': {
		modelId: 'deen',
	},
	'model.deletePair': {
		sourceLanguage: 'de',
		targetLanguage: 'en',
		force: true,
	},
	'model.cancelPairDownload': {
		sourceLanguage: 'de',
		targetLanguage: 'en',
	},
	'model.operation.status': {
		operationId: 'op-1',
	},
	'engine.initialize': {},
	'engine.dispose': {
		reason: 'idle',
	},
	'engine.status': {},
	'engine.loadModel': {
		modelId: 'deen',
		revision: 'rev-1',
		sourceLanguage: 'de',
		targetLanguage: 'en',
	},
	'engine.unloadModel': { modelId: 'deen' },
	'engine.translate': {
		modelIds: ['deen'],
		segments: ['Hello'],
	},
	'engine.cancelTranslation': { targetRequestId: 'req-1', reason: 'user' },
	'zstd.push': { decoderId: 'decoder-1', chunk: 'aGk=', last: false, maxDecodedBytes: 1024 },
	'zstd.close': { decoderId: 'decoder-1' },
};

const validEventPayloads: { [T in EventType]: EventPayload<T> } = {
	'translation.progress': {
		requestId: 'req-1',
		tabId: 1,
		completed: 1,
		total: 2,
		percentage: 50,
		stage: 'translating',
	},
	'model.download.progress': {
		operationId: 'op-1',
		modelId: 'deen',
		downloadedBytes: 1024,
		totalBytes: 4096,
		percentage: 25,
		stage: 'downloading',
	},
	'model.download.completed': {
		operationId: 'op-1',
		modelId: 'deen',
	},
	'model.download.failed': {
		operationId: 'op-1',
		modelId: 'deen',
		error: createProtocolError('MODEL_DOWNLOAD_FAILED', 'Download failed.'),
	},
	'model.status.changed': {
		modelId: 'deen',
		previousStatus: 'downloading',
		status: 'installed',
	},
	'engine.status.changed': {
		status: 'ready',
		loadedModelIds: ['deen'],
	},
};

describe('validateRequestMessage', () => {
	it('accepts a valid message for every request type', () => {
		for (const type of REQUEST_TYPES) {
			const request = createRequestMessage(type, validRequestPayloads[type]);
			const result = validateRequestMessage(request);

			expect(result.success, `Expected ${type} to be valid`).toBe(true);

			if (result.success) {
				expect(result.data.type).toBe(type);
				expect(result.data.payload).toEqual(validRequestPayloads[type]);
				expect(result.data.requestId).toBe(request.requestId);
			}
		}
	});

	it('accepts 5000 UTF-16 code units for popup text translation', () => {
		const text = 'a'.repeat(5000);
		const request = createRequestMessage('translation.text.start', {
			sourceLanguage: 'en',
			targetLanguage: 'de',
			text,
		});

		expect(validateRequestMessage(request).success).toBe(true);
	});

	it('rejects popup text longer than 5000 UTF-16 code units', () => {
		const request = createRequestMessage('translation.text.start', {
			sourceLanguage: 'en',
			targetLanguage: 'de',
			text: 'a'.repeat(5001),
		});

		expect(validateRequestMessage(request).success).toBe(false);
	});

	it('counts astral characters in UTF-16 code units', () => {
		const accepted = createRequestMessage('translation.text.start', {
			sourceLanguage: 'en',
			targetLanguage: 'de',
			text: '😀'.repeat(2500),
		});
		const rejected = createRequestMessage('translation.text.start', {
			sourceLanguage: 'en',
			targetLanguage: 'de',
			text: '😀'.repeat(2501),
		});

		expect(validateRequestMessage(accepted).success).toBe(true);
		expect(validateRequestMessage(rejected).success).toBe(false);
	});

	it('rejects non-object input with INVALID_MESSAGE', () => {
		const result = validateRequestMessage(null);

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_MESSAGE');
		}
	});

	it('rejects an unsupported protocol version', () => {
		const request = createRequestMessage('model.check', { modelId: 'deen' });
		const result = validateRequestMessage({ ...request, protocolVersion: 2 });

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('UNSUPPORTED_PROTOCOL_VERSION');
		}
	});

	it('rejects an unknown message type', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'translation.unknown',
			payload: {},
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('UNKNOWN_MESSAGE_TYPE');
		}
	});

	it('rejects a missing requestId', () => {
		const request = createRequestMessage('model.check', { modelId: 'deen' });
		const result = validateRequestMessage({ ...request, requestId: undefined });

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_MESSAGE');
		}
	});

	it('rejects an invalid payload with INVALID_PAYLOAD', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'model.check',
			payload: { modelId: '' },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects a translation.start payload with missing required fields', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'translation.start',
			payload: { sourceLanguage: 'en', targetLanguage: 'de', text: 'Hello' },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects a translation.start payload with an unknown input format', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'translation.start',
			payload: {
				sourceLanguage: 'en',
				targetLanguage: 'de',
				segmentId: 'seg-1',
				format: 'markdown',
				generation: 0,
				text: 'Hello',
			},
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects a translation.start payload with a negative generation', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'translation.start',
			payload: {
				sourceLanguage: 'en',
				targetLanguage: 'de',
				segmentId: 'seg-1',
				format: 'text',
				generation: -1,
				text: 'Hello',
			},
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects a translation.start payload with an empty segmentId', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'translation.start',
			payload: {
				sourceLanguage: 'en',
				targetLanguage: 'de',
				segmentId: '',
				format: 'text',
				generation: 0,
				text: 'Hello',
			},
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects an engine.status payload that is not empty', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.status',
			payload: { unexpected: true },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects an engine.initialize payload that is not empty', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.initialize',
			payload: { modelIds: ['deen'] },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects an engine.translate payload with more than two modelIds', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.translate',
			payload: { modelIds: ['a', 'b', 'c'], segments: ['Hello'] },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects an engine.translate payload with empty segments', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.translate',
			payload: { modelIds: ['deen'], segments: [] },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);
	});

	it('rejects an engine.translate payload with unknown options', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.translate',
			payload: { modelIds: ['deen'], segments: ['Hello'], options: { html: 'yes' } },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects an engine.loadModel payload with missing revision', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.loadModel',
			payload: { modelId: 'deen', sourceLanguage: 'de', targetLanguage: 'en' },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects an engine.cancelTranslation payload with an unknown reason', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.cancelTranslation',
			payload: { targetRequestId: 'req-1', reason: 'whenever' },
			requestId: 'req-1',
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('accepts engine.translate payloads that survive a JSON round-trip', () => {
		// The internal engine operations must stay byte-free: runtime messaging
		// JSON-serializes payloads, so a binary-bearing payload would be corrupted
		// in transit (protocol.md §6.4).
		const payload: RequestPayload<'engine.translate'> = {
			modelIds: ['deen'],
			segments: ['Hello'],
			options: { html: true },
		};
		const roundTripped = JSON.parse(JSON.stringify(payload));
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'engine.translate',
			payload: roundTripped,
			requestId: 'req-1',
		});

		expect(result.success).toBe(true);

		if (result.success) {
			expect(result.data.payload).toEqual(payload);
		}
	});

	it('strips unknown payload fields', () => {
		const result = validateRequestMessage({
			protocolVersion: 1,
			type: 'model.check',
			payload: { modelId: 'deen', injected: 'value' },
			requestId: 'req-1',
		});

		expect(result.success).toBe(true);

		if (result.success) {
			expect(result.data.payload).toEqual({ modelId: 'deen' });
		}
	});
});

describe('validateEventMessage', () => {
	it('accepts a valid message for every event type', () => {
		for (const type of EVENT_TYPES) {
			const event = createEventMessage(type, validEventPayloads[type]);
			const result = validateEventMessage(event);

			expect(result.success, `Expected ${type} to be valid`).toBe(true);

			if (result.success) {
				expect(result.data.type).toBe(type);
				expect(result.data.payload).toEqual(validEventPayloads[type]);
				expect(result.data.eventId).toBe(event.eventId);
				expect(result.data.timestamp).toBe(event.timestamp);
			}
		}
	});

	it('rejects an unknown event type', () => {
		const result = validateEventMessage({
			protocolVersion: 1,
			type: 'model.download.resumed',
			payload: {},
			eventId: 'evt-1',
			timestamp: Date.now(),
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('UNKNOWN_MESSAGE_TYPE');
		}
	});

	it('rejects a missing eventId or timestamp', () => {
		const base = {
			protocolVersion: 1,
			type: 'model.download.completed',
			payload: { operationId: 'op-1', modelId: 'deen' },
		};

		const missingEventId = validateEventMessage({ ...base, timestamp: Date.now() });
		const missingTimestamp = validateEventMessage({ ...base, eventId: 'evt-1' });

		expect(missingEventId.success).toBe(false);
		expect(missingTimestamp.success).toBe(false);
	});

	it('rejects a translation.progress payload with out-of-range values', () => {
		const result = validateEventMessage({
			protocolVersion: 1,
			type: 'translation.progress',
			payload: {
				requestId: 'req-1',
				tabId: 1,
				completed: 1,
				total: 2,
				percentage: 150,
				stage: 'translating',
			},
			eventId: 'evt-1',
			timestamp: Date.now(),
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects a model.download.failed payload with an invalid error', () => {
		const result = validateEventMessage({
			protocolVersion: 1,
			type: 'model.download.failed',
			payload: {
				operationId: 'op-1',
				modelId: 'deen',
				error: { code: 'NOT_A_CODE', message: 'Broken.', retryable: false },
			},
			eventId: 'evt-1',
			timestamp: Date.now(),
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});
});

describe('validateResponseMessage', () => {
	it('accepts a valid successful response', () => {
		const response = createResponseMessage('req-1', createSuccessResult({ cancelled: true }));
		const result = validateResponseMessage(response);

		expect(result.success).toBe(true);

		if (result.success) {
			expect(result.data.requestId).toBe('req-1');
			expect(result.data.payload).toEqual({ success: true, data: { cancelled: true } });
		}
	});

	it('accepts a valid error response', () => {
		const response = createResponseMessage(
			'req-1',
			createErrorResult(
				createProtocolError('INTERNAL_ERROR', 'Unexpected failure.', { retryable: false }),
			),
		);
		const result = validateResponseMessage(response);

		expect(result.success).toBe(true);
	});

	it('rejects a message whose type is not "response"', () => {
		const result = validateResponseMessage({
			protocolVersion: 1,
			type: 'model.check',
			requestId: 'req-1',
			payload: { success: true, data: {} },
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_MESSAGE');
		}
	});

	it('rejects a successful result without data', () => {
		const result = validateResponseMessage({
			protocolVersion: 1,
			type: 'response',
			requestId: 'req-1',
			payload: { success: true },
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects a failed result with an invalid error', () => {
		const result = validateResponseMessage({
			protocolVersion: 1,
			type: 'response',
			requestId: 'req-1',
			payload: { success: false, error: { code: 'INVALID_MESSAGE' } },
		});

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});
});

describe('validateProtocolError', () => {
	it('accepts a valid protocol error and preserves details', () => {
		const result = validateProtocolError({
			code: 'MODEL_DOWNLOAD_FAILED',
			message: 'Network error.',
			retryable: true,
			details: { attempt: 2 },
		});

		expect(result.success).toBe(true);

		if (result.success) {
			expect(result.data.details).toEqual({ attempt: 2 });
		}
	});

	it('accepts the UNSUPPORTED_ROUTE code as a known protocol error', () => {
		const error = createProtocolError('UNSUPPORTED_ROUTE', 'The pair is pivot-only.', {
			details: { reason: 'pivot' },
			retryable: false,
		});
		const result = validateProtocolError(error);

		expect(result.success).toBe(true);

		if (result.success) {
			expect(result.data).toEqual(error);
		}
	});

	it('rejects an unknown error code, empty message, or missing retryable flag', () => {
		expect(validateProtocolError({ code: 'MYSTERY', message: 'x', retryable: true }).success).toBe(
			false,
		);
		expect(
			validateProtocolError({ code: 'INTERNAL_ERROR', message: '', retryable: true }).success,
		).toBe(false);
		expect(validateProtocolError({ code: 'INTERNAL_ERROR', message: 'x' }).success).toBe(false);
	});
});

// Every editing answer echoes the version it produced, so the three rule fixtures share one state.
const dictionaryStateFixture: ResponseData<'dictionary.state'> = {
	fingerprint: 'a1b2c3d4e5f60718',
	builtinDigest: '0718091a0b0c0d0e',
	revision: 3,
	ruleCount: 12,
	pairCount: 1,
	mapperId: 'sentence-spans',
	canMapPartial: false,
};

const dictionaryBuiltinSetFixture: DictionaryBuiltinSetEntry = {
	id: 'glyphlet.en-ru.ui-phrases',
	name: 'Glyphlet Surfing',
	version: '1',
	sourceLanguage: 'en',
	targetLanguage: 'ru',
	entryCount: 41,
	enabled: true,
};

const dictionaryRuleFixture: DictionaryRuleEntry = {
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

const dictionaryBuiltinWordFixture: DictionaryBuiltinWord = {
	setId: 'glyphlet.en-ru.ui-phrases',
	source: 'Skip',
	target: 'Пропустить',
	overriddenBy: dictionaryRuleFixture,
};

const userDictionaryFixture = {
	id: 'dict-1',
	name: 'Product names',
	enabled: true,
	sourceLanguage: 'en',
	targetLanguage: 'ru',
	words: [{ id: 'word-1', source: 'Glyphlet', target: 'Глифлет', enabled: true }],
};

const validResponseData: { [T in RequestType]: ResponseData<T> } = {
	'translation.start': {
		translatedText: 'Hallo',
		sourceLanguage: 'en',
		targetLanguage: 'de',
		route: { languages: ['en', 'de'], modelIds: ['deen'] },
	},
	'translation.cancel': { cancelled: true },
	'translation.text.start': {
		translatedText: 'Hallo',
		sourceLanguage: 'en',
		targetLanguage: 'de',
		route: { languages: ['en', 'de'], modelIds: ['deen'] },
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
			progress: { completed: 0, total: 2, percentage: 0 },
			hasAppliedContent: false,
			hasRestorationConflicts: false,
			error: null,
		},
	},
	'translation.stateQuery': {
		state: {
			state: 'translating',
			sourceLanguage: 'en',
			targetLanguage: 'de',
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
			targetLanguage: 'de',
			counts: { applied: 0, failed: 0, skipped: 0, deferred: 0 },
			hasAppliedContent: false,
			hasRestorationConflicts: false,
			error: null,
		},
		tabId: 1,
	},
	'translation.page.prepare': {
		sourceLanguage: 'en',
		tabId: 1,
	},
	'translation.page.state': {
		state: null,
		tabId: 1,
	},
	'translation.page.cancel': { stopped: true, tabId: 1 },
	'translation.page.restore': { restored: true, tabId: 1 },
	'translation.page.download': {
		models: [{ modelId: 'deen', operationId: 'op-1' }],
		tabId: 1,
	},
	'translation.page.downloadStatus': {
		operations: [{ modelId: 'deen', operationId: 'op-1', status: 'completed' }],
		tabId: 1,
	},
	'translation.page.cancelDownload': { cancelled: true },
	'translation.page.hello': { registered: true },
	'translation.page.frames.sync': { registered: true },
	'translation.page.controlState': { tabId: 1, control: null },
	'translation.page.control': { tabId: 1, control: null },
	'translation.page.runtimeControlState': { control: testPageControl },
	'translation.page.runtimeControl': { control: testPageControl },
	'ui.page.sync': { synced: 2 },
	'ui.page.teardown': { disposed: true, restoration: 'restored' },
	'elementRule.list': { origin: 'https://example.com', rules: [ELEMENT_RULE_FIXTURE] },
	'elementRule.sites': { sites: [{ origin: 'https://example.com', enabled: 1, total: 2 }] },
	'elementRule.save': {
		origin: 'https://example.com',
		rule: ELEMENT_RULE_FIXTURE,
		rules: [ELEMENT_RULE_FIXTURE],
	},
	'elementRule.toggle': { origin: 'https://example.com', rules: [ELEMENT_RULE_FIXTURE] },
	'elementRule.remove': { origin: 'https://example.com', rules: [] },
	'ui.elementPicker.start': { started: true },
	'ui.elementPicker.stop': { stopped: true },
	'elementPicker.run': { active: true },
	'ui.elementRule.preview': { previewing: true },
	'elementRule.preview': { previewing: true },
	'elementPicker.capture': {
		origin: 'https://example.com',
		rule: ELEMENT_RULE_FIXTURE,
		rules: [ELEMENT_RULE_FIXTURE],
	},
	'catalog.languages': {
		languages: ['en', 'de'],
		pairs: [{ sourceLanguage: 'en', targetLanguage: 'de' }],
	},
	'catalog.pairStatuses': {
		statuses: [
			{
				sourceLanguage: 'en',
				targetLanguage: 'de',
				ready: true,
				status: 'installed',
				modelIds: ['en-de'],
				installedAt: 1700000000000,
				installedBytes: 36000000,
				downloadBytes: 36000000,
			},
			{
				sourceLanguage: 'ru',
				targetLanguage: 'de',
				ready: false,
				status: 'loaded',
				viaLanguage: 'en',
				modelIds: ['ru-en', 'en-de'],
			},
		],
	},
	'catalog.modelInfo': {
		id: 'en-de',
		revision: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b',
		name: 'English to German',
		sourceLanguage: 'en',
		targetLanguage: 'de',
		architecture: 'base',
		upstreamVersion: '3.0',
		runtimeCompatibility: {
			modelFormatVersion: '3.0',
			gemmPrecision: 'int8shiftAlphaAll',
		},
		files: [
			{
				id: 'model.en-de.intgemm.alphas.bin',
				role: 'model',
				sizeBytes: 31561787,
				sha256: 'd43baa7ab565a6cdc2bc230a4ab6fcaf7b4a871e53e42cc7128e55871ef36086',
				sources: [
					{
						provider: 'mozilla',
						url: 'https://example.com/model.zst',
						sizeBytes: 23075105,
						sha256: '9fcf5aab91e10bfe5e92cc09d1721b7f80315c518452aac77e0a5bccdc7e69ae',
						encoding: 'zstd',
					},
				],
				provenance: { recordId: 'record-1', lastModified: 1758912285903 },
			},
		],
		license: {
			spdxId: 'MPL-2.0',
			url: 'https://www.mozilla.org/MPL/2.0/',
		},
	},
	'model.check': { modelId: 'deen', available: true, status: 'installed' },
	'dictionary.state': dictionaryStateFixture,
	'dictionary.rule.list': {
		sets: [dictionaryBuiltinSetFixture],
		words: [dictionaryBuiltinWordFixture],
		rules: [dictionaryRuleFixture],
		diagnostics: ['The built-in set fr → ru is not available.'],
		state: dictionaryStateFixture,
	},
	'dictionary.rule.save': { rule: dictionaryRuleFixture, state: dictionaryStateFixture },
	'dictionary.rule.delete': { deleted: true, state: dictionaryStateFixture },
	'dictionary.set.toggle': {
		sets: [{ ...dictionaryBuiltinSetFixture, enabled: false }],
		state: dictionaryStateFixture,
	},
	'dictionary.user.list': { dictionaries: [userDictionaryFixture], state: dictionaryStateFixture },
	'dictionary.user.create': { dictionary: userDictionaryFixture, state: dictionaryStateFixture },
	'dictionary.user.delete': { deleted: true, state: dictionaryStateFixture },
	'dictionary.user.toggle': {
		dictionary: { ...userDictionaryFixture, enabled: false },
		state: dictionaryStateFixture,
	},
	'dictionary.user.word.add': {
		dictionary: userDictionaryFixture,
		state: dictionaryStateFixture,
	},
	'dictionary.user.word.update': {
		dictionary: userDictionaryFixture,
		state: dictionaryStateFixture,
	},
	'dictionary.user.word.delete': {
		dictionary: userDictionaryFixture,
		state: dictionaryStateFixture,
	},
	'model.download': { operationId: 'op-1', status: 'accepted' },
	'model.cancelDownload': { cancelled: false },
	'model.delete': { modelId: 'deen', deleted: true },
	'model.deletePair': {
		deletedModelIds: ['deen-en'],
		keptModelIds: ['shared'],
		failedModelIds: [],
		affectedPairs: [{ sourceLanguage: 'de', targetLanguage: 'fr', modelIds: ['shared'] }],
	},
	'model.cancelPairDownload': { cancelledModelIds: ['deen-en'] },
	'model.operation.status': {
		operationId: 'op-1',
		modelId: 'deen',
		status: 'downloading',
		downloadedBytes: 1024,
		totalBytes: 4096,
	},
	'engine.initialize': { initialized: true, loadedModelIds: ['deen'] },
	'engine.dispose': { disposed: true },
	'engine.status': { status: 'ready', loadedModelIds: ['deen'] },
	'engine.loadModel': { modelId: 'deen', reused: false },
	'engine.unloadModel': { unloaded: true },
	'engine.translate': {
		segments: [
			{
				index: 0,
				text: 'Hallo',
				sentences: [{ source: { begin: 0, end: 5 }, target: { begin: 0, end: 5 } }],
			},
		],
	},
	'engine.cancelTranslation': { cancelled: true },
	'zstd.push': { chunks: ['aGk='] },
	'zstd.close': { closed: true },
};

describe('validateResponseData', () => {
	it('accepts valid result data for every request type', () => {
		for (const type of REQUEST_TYPES) {
			const result = validateResponseData(type, validResponseData[type]);

			expect(result.success, `Expected ${type} result data to be valid`).toBe(true);

			if (result.success) {
				expect(result.data).toEqual(validResponseData[type]);
			}
		}
	});

	it('strips unknown fields from result data', () => {
		const result = validateResponseData('translation.cancel', {
			cancelled: true,
			unexpected: 'value',
		});

		expect(result.success).toBe(true);

		if (result.success) {
			expect(result.data).toEqual({ cancelled: true });
		}
	});

	it('accepts an empty translatedText so the renderer owns the empty-output verdict', () => {
		const result = validateResponseData('translation.start', {
			translatedText: '',
			sourceLanguage: 'en',
			targetLanguage: 'de',
			route: { languages: ['en', 'de'], modelIds: ['deen'] },
		});

		expect(result.success).toBe(true);
	});

	it('keeps the optional overlay fields on a translation result', () => {
		const result = validateResponseData('translation.text.start', {
			translatedText: 'Überspringen',
			sourceLanguage: 'en',
			targetLanguage: 'de',
			route: { languages: ['en', 'de'], modelIds: [] },
			dictionaryFingerprint: 'a1b2c3d4e5f60718',
			overlayAppliedCount: 1,
			overlaySource: 'rule',
		});

		expect(result.success).toBe(true);

		if (result.success) {
			expect(result.data).toEqual({
				translatedText: 'Überspringen',
				sourceLanguage: 'en',
				targetLanguage: 'de',
				route: { languages: ['en', 'de'], modelIds: [] },
				dictionaryFingerprint: 'a1b2c3d4e5f60718',
				overlayAppliedCount: 1,
				overlaySource: 'rule',
			});
		}
	});

	it('omits absent overlay fields so an overlay-less result keeps its old shape', () => {
		const result = validateResponseData('translation.text.start', {
			translatedText: 'Hallo',
			sourceLanguage: 'en',
			targetLanguage: 'de',
			route: { languages: ['en', 'de'], modelIds: ['deen'] },
		});

		expect(result.success).toBe(true);

		if (result.success) {
			expect(Object.keys(result.data).sort()).toEqual([
				'route',
				'sourceLanguage',
				'targetLanguage',
				'translatedText',
			]);
		}
	});

	it('rejects an unknown overlay source, a fractional applied count and an empty fingerprint', () => {
		const base = {
			translatedText: 'Hallo',
			sourceLanguage: 'en',
			targetLanguage: 'de',
			route: { languages: ['en', 'de'], modelIds: ['deen'] },
		};

		expect(
			validateResponseData('translation.start', { ...base, overlaySource: 'guessed' }).success,
		).toBe(false);
		expect(
			validateResponseData('translation.start', { ...base, overlayAppliedCount: 1.5 }).success,
		).toBe(false);
		expect(
			validateResponseData('translation.start', { ...base, dictionaryFingerprint: '' }).success,
		).toBe(false);
	});

	it('rejects a dictionary state without mapper identity or with negative counts', () => {
		expect(
			validateResponseData('dictionary.state', {
				fingerprint: 'a1b2c3d4e5f60718',
				builtinDigest: '0718091a0b0c0d0e',
				revision: 0,
				ruleCount: 0,
				pairCount: 0,
				canMapPartial: false,
			}).success,
		).toBe(false);

		expect(
			validateResponseData('dictionary.state', {
				fingerprint: 'a1b2c3d4e5f60718',
				builtinDigest: '0718091a0b0c0d0e',
				revision: -1,
				ruleCount: 0,
				pairCount: 0,
				mapperId: 'sentence-spans',
				canMapPartial: false,
			}).success,
		).toBe(false);
	});

	it('rejects a dictionary state request that carries a payload', () => {
		expect(
			validateRequestMessage(createRequestMessage('dictionary.state', { pair: 'en-de' } as never))
				.success,
		).toBe(false);
	});

	it('accepts a set switch that names the dictionary and the position it was moved to', () => {
		const message = createRequestMessage('dictionary.set.toggle', {
			setId: 'glyphlet.en-ru.ui-phrases',
			enabled: false,
		});

		const result = validateRequestMessage(message);

		expect(result.success).toBe(true);

		if (result.success) {
			expect(Object.keys(result.data.payload).sort()).toEqual(['enabled', 'setId']);
		}
	});

	it('rejects a set switch without a dictionary to switch, with an oversized id, or with a non-boolean position', () => {
		const base = { setId: 'glyphlet.en-ru.ui-phrases', enabled: true };

		for (const payload of [
			{ ...base, setId: '' },
			{ ...base, setId: 'x'.repeat(121) },
			{ setId: base.setId },
			{ ...base, enabled: 'off' },
			{ ...base, enabled: 0 },
		]) {
			expect(
				validateRequestMessage(createRequestMessage('dictionary.set.toggle', payload as never))
					.success,
				JSON.stringify(payload),
			).toBe(false);
		}
	});

	it('rejects a set answer whose dictionary has no name, no count or an unknown switch', () => {
		const answer = (set: unknown): boolean =>
			validateResponseData('dictionary.set.toggle', {
				sets: [set],
				state: dictionaryStateFixture,
			}).success;

		expect(answer(dictionaryBuiltinSetFixture)).toBe(true);
		expect(answer({ ...dictionaryBuiltinSetFixture, name: '' })).toBe(false);
		expect(answer({ ...dictionaryBuiltinSetFixture, entryCount: -1 })).toBe(false);
		expect(answer({ ...dictionaryBuiltinSetFixture, enabled: 'yes' })).toBe(false);
		expect(answer({ ...dictionaryBuiltinSetFixture, id: '' })).toBe(false);
	});

	it('keeps a phrase out of a set answer even if a runtime tried to send one', () => {
		const result = validateResponseData('dictionary.set.toggle', {
			sets: [{ ...dictionaryBuiltinSetFixture, source: 'Skip', target: 'Пропустить' }],
			state: dictionaryStateFixture,
		});

		// A shipped phrase is not writable, so the answer carries the switch and nothing else.
		if (!result.success) {
			throw new Error(result.error.message);
		}

		expect(Object.keys(result.data.sets[0] ?? {}).sort()).toEqual([
			'enabled',
			'entryCount',
			'id',
			'name',
			'sourceLanguage',
			'targetLanguage',
			'version',
		]);
	});

	it('validates built-in words and the optional user rule overriding each one', () => {
		const answer = (word: unknown): boolean =>
			validateResponseData('dictionary.rule.list', {
				sets: [dictionaryBuiltinSetFixture],
				words: [word],
				rules: [dictionaryRuleFixture],
				diagnostics: [],
				state: dictionaryStateFixture,
			}).success;

		expect(answer(dictionaryBuiltinWordFixture)).toBe(true);
		expect(answer({ ...dictionaryBuiltinWordFixture, overriddenBy: null })).toBe(true);
		expect(answer({ ...dictionaryBuiltinWordFixture, setId: '' })).toBe(false);
		expect(answer({ ...dictionaryBuiltinWordFixture, source: '' })).toBe(false);
		expect(answer({ ...dictionaryBuiltinWordFixture, target: '' })).toBe(false);
		expect(answer({ ...dictionaryBuiltinWordFixture, overriddenBy: undefined })).toBe(false);
		expect(
			answer({
				...dictionaryBuiltinWordFixture,
				overriddenBy: { ...dictionaryRuleFixture, id: '' },
			}),
		).toBe(false);
		expect(
			validateResponseData('dictionary.rule.list', {
				sets: [dictionaryBuiltinSetFixture],
				rules: [dictionaryRuleFixture],
				diagnostics: [],
				state: dictionaryStateFixture,
			}).success,
		).toBe(false);
	});

	it('rejects an oversized page segment and an oversized operation-id batch', () => {
		const oversizedSegment = validateRequestMessage({
			protocolVersion: 1,
			type: 'request',
			requestId: 'req-1',
			payload: {
				type: 'translation.start',
				payload: {
					sourceLanguage: 'en',
					targetLanguage: 'de',
					segmentId: 'seg-1',
					format: 'text',
					generation: 0,
					text: 'x'.repeat(10_001),
				},
			},
		});

		expect(oversizedSegment.success).toBe(false);

		const oversizedStatus = validateRequestMessage({
			protocolVersion: 1,
			type: 'request',
			requestId: 'req-2',
			payload: {
				type: 'translation.page.downloadStatus',
				payload: {
					sourceLanguage: 'en',
					targetLanguage: 'de',
					operationIds: Array.from({ length: 33 }, (_, index) => `op-${index}`),
				},
			},
		});

		expect(oversizedStatus.success).toBe(false);
	});

	it('rejects non-object result data with INVALID_PAYLOAD', () => {
		const result = validateResponseData('translation.cancel', null);

		expect(result.success).toBe(false);

		if (!result.success) {
			expect(result.error.code).toBe('INVALID_PAYLOAD');
		}
	});

	it('rejects a missing required field', () => {
		const result = validateResponseData('translation.cancel', {});

		expect(result.success).toBe(false);
	});

	it('rejects an unknown enum value', () => {
		const result = validateResponseData('model.check', {
			modelId: 'deen',
			available: true,
			status: 'unknown_status',
		});

		expect(result.success).toBe(false);
	});

	it('rejects a wrong field type', () => {
		const result = validateResponseData('translation.cancel', { cancelled: 'yes' });

		expect(result.success).toBe(false);
	});

	it('rejects a pair status answer without model ids', () => {
		const result = validateResponseData('catalog.pairStatuses', {
			statuses: [{ sourceLanguage: 'en', targetLanguage: 'de', ready: true, status: 'installed' }],
		});

		expect(result.success).toBe(false);
	});

	it('rejects a model info answer whose file misses its checksum', () => {
		const result = validateResponseData('catalog.modelInfo', {
			id: 'en-de',
			revision: 'rev-1',
			name: 'English to German',
			sourceLanguage: 'en',
			targetLanguage: 'de',
			architecture: 'base',
			upstreamVersion: '3.0',
			runtimeCompatibility: { modelFormatVersion: '3.0', gemmPrecision: 'int8shiftAlphaAll' },
			files: [
				{
					id: 'model.ende.intgemm.alphas.bin',
					role: 'model',
					sizeBytes: 10,
					sources: [],
					provenance: { recordId: 'record-1', lastModified: 1 },
				},
			],
			license: { spdxId: 'MPL-2.0', url: 'https://www.mozilla.org/MPL/2.0/' },
		});

		expect(result.success).toBe(false);
	});

	it('rejects an unexpected acceptance status for model.download', () => {
		const result = validateResponseData('model.download', {
			operationId: 'op-1',
			status: 'completed',
		});

		expect(result.success).toBe(false);
	});

	it('rejects an invalid embedded error in model.operation.status', () => {
		const result = validateResponseData('model.operation.status', {
			operationId: 'op-1',
			modelId: 'deen',
			status: 'failed',
			downloadedBytes: 0,
			error: { code: 'MADE_UP', message: 'Broken.' },
		});

		expect(result.success).toBe(false);
	});

	it('rejects a negative downloadedBytes value', () => {
		const result = validateResponseData('model.operation.status', {
			operationId: 'op-1',
			modelId: 'deen',
			status: 'downloading',
			downloadedBytes: -1,
		});

		expect(result.success).toBe(false);
	});
});

describe('iframe control fields', () => {
	it.each([
		'translation.startPage',
		'translation.stopPage',
		'translation.restore',
		'ui.page.teardown',
	] as const)('rejects invalid translation generations for %s', (type) => {
		for (const translationGeneration of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1']) {
			expect(
				validateRequestMessage(
					createRequestMessage(type, {
						...validRequestPayloads[type],
						translationGeneration,
					} as never),
				).success,
			).toBe(false);
		}
	});

	it('retains the child session and generation in a teardown request', () => {
		const payload = { tabId: 1, frameId: 2, sessionId: 'child', translationGeneration: 3 };
		const request = createRequestMessage('ui.page.teardown', payload);

		expect(validateRequestMessage(request)).toEqual(
			createSuccessResult({ type: request.type, payload, requestId: request.requestId }),
		);
	});

	it('retains session identity and generation in a document snapshot response', () => {
		const state = validResponseData['translation.stateQuery'];
		expect(
			validateResponseData('translation.stateQuery', {
				...state,
				sessionId: 'child-session',
				translationGeneration: 3,
			}),
		).toEqual(
			createSuccessResult({ ...state, sessionId: 'child-session', translationGeneration: 3 }),
		);
	});
});
