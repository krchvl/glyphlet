import { describe, expect, it } from 'vitest';

import { createProtocolError } from './protocol';
import {
	createErrorResult,
	createEventMessage,
	createRequestMessage,
	createResponseMessage,
	createSuccessResult,
	generateIdentifier,
	isSupportedProtocolVersion,
	PROTOCOL_VERSION,
} from './protocol';

describe('isSupportedProtocolVersion', () => {
	it('accepts the current protocol version', () => {
		expect(isSupportedProtocolVersion(PROTOCOL_VERSION)).toBe(true);
	});

	it('rejects other versions and invalid values', () => {
		expect(isSupportedProtocolVersion(2)).toBe(false);
		expect(isSupportedProtocolVersion('1')).toBe(false);
		expect(isSupportedProtocolVersion(undefined)).toBe(false);
		expect(isSupportedProtocolVersion(null)).toBe(false);
	});
});

describe('generateIdentifier', () => {
	it('produces unique identifiers', () => {
		const first = generateIdentifier();
		const second = generateIdentifier();

		expect(first).not.toBe(second);
		expect(first).toMatch(/^[0-9a-f-]{36}$/);
	});
});

describe('createRequestMessage', () => {
	it('creates a versioned request envelope with a generated requestId', () => {
		const payload = { modelId: 'deen' };
		const message = createRequestMessage('model.check', payload);

		expect(message.protocolVersion).toBe(1);
		expect(message.type).toBe('model.check');
		expect(message.payload).toEqual(payload);
		expect(message.requestId).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('infers payload and response types from the message name', () => {
		const message = createRequestMessage('translation.start', {
			sourceLanguage: 'en',
			targetLanguage: 'de',
			segmentId: 'seg-1',
			format: 'text',
			generation: 0,
			text: 'Hello',
		});

		expect(message.payload.text).toBe('Hello');
	});
});

describe('createResponseMessage', () => {
	it('echoes the originating requestId and carries the result', () => {
		const response = createResponseMessage('req-1', createSuccessResult({ cancelled: true }));

		expect(response.protocolVersion).toBe(1);
		expect(response.type).toBe('response');
		expect(response.requestId).toBe('req-1');
		expect(response.payload).toEqual({ success: true, data: { cancelled: true } });
	});

	it('carries an error result without throwing', () => {
		const error = createProtocolError('TRANSLATION_FAILED', 'Engine error.');
		const response = createResponseMessage('req-1', createErrorResult(error));

		expect(response.payload.success).toBe(false);

		if (!response.payload.success) {
			expect(response.payload.error.code).toBe('TRANSLATION_FAILED');
			expect(response.payload.error.retryable).toBe(true);
		}
	});
});

describe('createEventMessage', () => {
	it('creates a versioned event envelope with eventId and timestamp', () => {
		const payload = {
			operationId: 'op-1',
			modelId: 'deen',
		};
		const event = createEventMessage('model.download.completed', payload);

		expect(event.protocolVersion).toBe(1);
		expect(event.type).toBe('model.download.completed');
		expect(event.payload).toEqual(payload);
		expect(event.eventId).toMatch(/^[0-9a-f-]{36}$/);
		expect(event.timestamp).toBeGreaterThan(0);
	});
});
