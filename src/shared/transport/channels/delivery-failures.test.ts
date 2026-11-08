import { describe, expect, it } from 'vitest';

import { createDeliveryFailureClassifier } from './delivery-failures';

describe('createDeliveryFailureClassifier', () => {
	it('classifies chrome runtime failures', () => {
		const classify = createDeliveryFailureClassifier('chrome');

		expect(classify(new Error('Receiving end does not exist.'))).toBe('context-unavailable');
		expect(classify(new Error('The message channel closed before a response was received.'))).toBe(
			'response-channel-closed',
		);
	});

	it('classifies firefox runtime failures', () => {
		const classify = createDeliveryFailureClassifier('firefox');

		expect(classify(new Error('Message manager disconnected'))).toBe('response-channel-closed');
	});

	it('falls back to unknown for a missing tab in both browsers', () => {
		const chrome = createDeliveryFailureClassifier('chrome');
		const firefox = createDeliveryFailureClassifier('firefox');

		expect(chrome(new Error('No tab with id: 42.'))).toBe('unknown');
		expect(firefox(new Error('No tab with id: 42.'))).toBe('unknown');
	});

	it('rejects an unknown build target at creation', () => {
		expect(() => createDeliveryFailureClassifier('safari' as 'chrome')).toThrow(
			'Unsupported browser build target: safari',
		);
	});
});
