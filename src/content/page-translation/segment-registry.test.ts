import { describe, expect, it } from 'vitest';

import { createSegmentRegistry } from './segment-registry';
import type { TranslationSegment } from './segmenter';

function createSegment(segmentId: string): TranslationSegment {
	return {
		segmentId,
		rootContainer: {} as Element,
		input: { format: 'text', text: `payload of ${segmentId}` },
		lang: null,
		generation: 0,
		snapshot: {
			container: {} as Element,
			containerLinkAttributes: null,
			textRanges: [],
			inlineElements: [],
		},
	};
}

describe('createSegmentRegistry', () => {
	it('stores and returns segments by id', () => {
		const registry = createSegmentRegistry();
		const segment = createSegment('s1');

		registry.add(segment);

		expect(registry.get('s1')).toBe(segment);
		expect(registry.get('missing')).toBeUndefined();
	});

	it('invalidate returns a new immutable version with an increased generation', () => {
		const registry = createSegmentRegistry();
		const segment = createSegment('s1');
		registry.add(segment);

		const next = registry.invalidate('s1');

		expect(next).toBeDefined();
		expect(next?.generation).toBe(1);
		expect(next).not.toBe(segment);
		expect(segment.generation).toBe(0);

		expect(registry.get('s1')).toBe(next);
	});

	it('supports repeated invalidation and keeps every observed version intact', () => {
		const registry = createSegmentRegistry();
		const segment = createSegment('s1');
		registry.add(segment);

		const first = registry.invalidate('s1');
		const observed = registry.get('s1');
		const second = registry.invalidate('s1');

		expect(first?.generation).toBe(1);
		expect(second?.generation).toBe(2);
		expect(observed?.generation).toBe(1);
	});

	it('invalidateAll bumps the generation of every stored segment', () => {
		const registry = createSegmentRegistry();
		registry.add(createSegment('s1'));
		registry.add(createSegment('s2'));

		registry.invalidateAll();

		expect(registry.get('s1')?.generation).toBe(1);
		expect(registry.get('s2')?.generation).toBe(1);
	});

	it('invalidate of an unknown segment is a no-op', () => {
		const registry = createSegmentRegistry();

		expect(registry.invalidate('missing')).toBeUndefined();
	});

	it('delete removes the record so results can no longer be applied', () => {
		const registry = createSegmentRegistry();
		registry.add(createSegment('s1'));

		expect(registry.delete('s1')).toBe(true);
		expect(registry.get('s1')).toBeUndefined();
		expect(registry.delete('s1')).toBe(false);
	});

	it('clear removes everything', () => {
		const registry = createSegmentRegistry();
		registry.add(createSegment('s1'));
		registry.add(createSegment('s2'));

		registry.clear();

		expect(registry.get('s1')).toBeUndefined();
		expect(registry.get('s2')).toBeUndefined();
	});
});
