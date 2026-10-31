import { describe, expect, it } from 'vitest';

import { createChromeAdapter } from './chrome';

describe('createChromeAdapter', () => {
	it('exposes the chrome adapter id', () => {
		expect(createChromeAdapter().id).toBe('chrome');
	});

	describe('classifyDeliveryError', () => {
		const adapter = createChromeAdapter();

		it.each([
			['Extension context invalidated.', 'context-invalidated'],
			['extension context invalidated', 'context-invalidated'],
			['Extension   context INVALIDATED during send', 'context-invalidated'],
			['Could not establish connection. Receiving end does not exist.', 'context-unavailable'],
			['receiving end does not exist', 'context-unavailable'],
			['The message port closed before a response was received.', 'response-channel-closed'],
			[
				'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received.',
				'response-channel-closed',
			],
			['The message channel closed before a response was received.', 'response-channel-closed'],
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
