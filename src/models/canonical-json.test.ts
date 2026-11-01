import { describe, expect, it } from 'vitest';

import { canonicalJson } from './canonical-json';

describe('canonicalJson', () => {
	it('sorts object keys', () => {
		expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
	});

	// localeCompare would place 'a' before 'A' in many ICU locales; canonical output must
	// not depend on the environment.
	it('orders keys by Unicode code units', () => {
		expect(canonicalJson({ a: 1, A: 2 })).toBe('{"A":2,"a":1}');
	});

	it('sorts nested keys recursively and preserves array order', () => {
		expect(canonicalJson({ outer: { b: 1, a: [2, 1] } })).toBe('{"outer":{"a":[2,1],"b":1}}');
	});
});
