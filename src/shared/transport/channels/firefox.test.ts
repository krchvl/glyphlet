import { describe, expect, it } from 'vitest';

import { createFirefoxAdapter } from './firefox';

describe('createFirefoxAdapter', () => {
	it('exposes the firefox adapter id', () => {
		expect(createFirefoxAdapter().id).toBe('firefox');
	});

	describe('classifyDeliveryError', () => {
		const adapter = createFirefoxAdapter();

		it.each([
			['Extension context invalidated', 'context-invalidated'],
			['EXTENSION CONTEXT   invalidated while sending', 'context-invalidated'],
			['Could not establish connection. Receiving end does not exist.', 'context-unavailable'],
			['The message port closed before a response was received.', 'response-channel-closed'],
			['Message manager disconnected', 'response-channel-closed'],
			['Something else went wrong', 'unknown'],
		])('classifies %j as %s', (message, expected) => {
			expect(adapter.classifyDeliveryError(new Error(message))).toBe(expected);
		});

		it('classifies a string cause by its content', () => {
			expect(adapter.classifyDeliveryError('Receiving end does not exist')).toBe(
				'context-unavailable',
			);
		});

		it('falls back to unknown for causes without a usable description', () => {
			expect(adapter.classifyDeliveryError(undefined)).toBe('unknown');
			expect(adapter.classifyDeliveryError(null)).toBe('unknown');
			expect(adapter.classifyDeliveryError({ code: 42 })).toBe('unknown');
			expect(adapter.classifyDeliveryError(new Error(''))).toBe('unknown');
		});
	});
});
