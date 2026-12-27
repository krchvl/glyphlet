import { describe, expect, it } from 'vitest';

import { isProtocolMessageKey, protocolMessage, sameLocalizedMessage } from './protocol-messages';

describe('protocol messages', () => {
	it('recognizes only the keys the protocol may carry', () => {
		expect(isProtocolMessageKey('error.modelMissing')).toBe(true);
		expect(isProtocolMessageKey('menu.settings.title')).toBe(false);
		expect(isProtocolMessageKey('toString')).toBe(false);
		expect(isProtocolMessageKey(undefined)).toBe(false);
	});

	it('omits empty parameters so the wire payload stays minimal', () => {
		expect(protocolMessage('error.generic')).toEqual({ key: 'error.generic' });
		expect(protocolMessage('error.generic', {})).toEqual({ key: 'error.generic', params: {} });
	});

	it('compares descriptors by key and parameters', () => {
		expect(sameLocalizedMessage(null, null)).toBe(true);
		expect(sameLocalizedMessage(null, protocolMessage('error.generic'))).toBe(false);
		expect(
			sameLocalizedMessage(protocolMessage('error.generic'), protocolMessage('error.generic')),
		).toBe(true);
		expect(
			sameLocalizedMessage(
				protocolMessage('error.generic', { count: 1 }),
				protocolMessage('error.generic', { count: 2 }),
			),
		).toBe(false);
		expect(
			sameLocalizedMessage(
				protocolMessage('error.generic', { count: 1 }),
				protocolMessage('error.generic', { count: 1, pair: 'en → es' }),
			),
		).toBe(false);
		expect(
			sameLocalizedMessage(protocolMessage('error.modelMissing'), protocolMessage('error.generic')),
		).toBe(false);
	});
});
