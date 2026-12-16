import { describe, expect, it } from 'vitest';
import { createRequestMessage } from '../protocol';
import { validateRequestMessage, validateResponseData } from '../schemas';

const identity = { expectedTabId: 1, sessionId: 'document' };

describe('page control wire validation', () => {
	it.each([
		{ action: 'translate', ...identity },
		{ action: 'translate', sourceLanguage: 'en', targetLanguage: '', ...identity },
		{ action: 'cancel', expectedTabId: 1 },
		{ action: 'restore', expectedTabId: -1, sessionId: 'document' },
		{ action: 'setAutoTranslate', sourceLanguage: 'en', targetLanguage: 'es', ...identity },
		{
			action: 'setAutoTranslate',
			enabled: true,
			sourceLanguage: '',
			targetLanguage: 'es',
			...identity,
		},
		{ action: 'unknown', ...identity },
	])('rejects malformed or unpinned commands: %j', (payload) => {
		const request = {
			...createRequestMessage('translation.page.control', { action: 'cancel', ...identity }),
			payload,
		};

		expect(validateRequestMessage(request).success).toBe(false);
	});

	it('accepts a pinned automatic-translation switch command', () => {
		const request = createRequestMessage('translation.page.control', {
			action: 'setAutoTranslate',
			enabled: false,
			sourceLanguage: 'en',
			targetLanguage: 'es',
			...identity,
		});

		expect(validateRequestMessage(request).success).toBe(true);
	});

	it('preserves the document session on download cancellation', () => {
		const request = createRequestMessage('translation.page.cancelDownload', {
			sourceLanguage: 'en',
			targetLanguage: 'es',
			sessionId: 'document',
		});
		const result = validateRequestMessage(request);

		expect(result).toMatchObject({ success: true, data: { payload: { sessionId: 'document' } } });
	});

	it('refuses an invalid control response rather than accepting unchecked content data', () => {
		expect(
			validateResponseData('translation.page.controlState', {
				tabId: 1,
				control: { sessionId: 'document', phase: 'ready' },
			}).success,
		).toBe(false);
		expect(
			validateResponseData('translation.page.controlState', { tabId: null, control: null }).success,
		).toBe(true);
	});
});
