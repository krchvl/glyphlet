import { describe, expect, it } from 'vitest';

import {
	createDeliveryFailureClassifier,
	createTabDeliveryFailureClassifier,
} from './delivery-failures';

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
		expect(classify(new Error('No tab with id: 42.'))).toBe('unknown');
	});

	it('rejects an unknown build target at creation', () => {
		expect(() => createDeliveryFailureClassifier('safari' as 'chrome')).toThrow(
			'Unsupported browser build target: safari',
		);
	});
});

describe('createTabDeliveryFailureClassifier', () => {
	it('classifies a missing chrome tab as context-unavailable', () => {
		const classify = createTabDeliveryFailureClassifier('chrome');

		expect(classify(new Error('No tab with id: 42.'))).toBe('context-unavailable');
		expect(
			classify(new Error('Could not establish connection. Receiving end does not exist.')),
		).toBe('context-unavailable');
	});

	it('keeps chrome response-channel-closed classification', () => {
		const classify = createTabDeliveryFailureClassifier('chrome');

		expect(classify(new Error('The message port closed before a response was received.'))).toBe(
			'response-channel-closed',
		);
	});

	it('falls back to unknown for firefox wording not yet verified', () => {
		const classify = createTabDeliveryFailureClassifier('firefox');

		expect(classify(new Error('No tab with id: 42.'))).toBe('unknown');
		expect(classify(new Error('Message manager disconnected'))).toBe('response-channel-closed');
	});

	it('rejects an unknown build target at creation', () => {
		expect(() => createTabDeliveryFailureClassifier('safari' as 'chrome')).toThrow(
			'Unsupported browser build target: safari',
		);
	});
});
