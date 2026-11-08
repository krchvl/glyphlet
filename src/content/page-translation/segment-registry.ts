import type { TranslationSegment } from './segmenter';

export type SegmentRegistry = {
	add: (segment: TranslationSegment) => void;
	get: (segmentId: string) => TranslationSegment | undefined;
	invalidate: (segmentId: string) => TranslationSegment | undefined;
	invalidateAll: () => void;
	delete: (segmentId: string) => boolean;
	clear: () => void;
};

export function createSegmentRegistry(): SegmentRegistry {
	const records = new Map<string, TranslationSegment>();

	return {
		add(segment) {
			records.set(segment.segmentId, segment);
		},

		get(segmentId) {
			return records.get(segmentId);
		},

		invalidate(segmentId) {
			const current = records.get(segmentId);
			if (!current) {
				return undefined;
			}

			const next: TranslationSegment = { ...current, generation: current.generation + 1 };
			records.set(segmentId, next);
			return next;
		},

		invalidateAll() {
			for (const [segmentId, segment] of records) {
				records.set(segmentId, { ...segment, generation: segment.generation + 1 });
			}
		},

		delete(segmentId) {
			return records.delete(segmentId);
		},

		clear() {
			records.clear();
		},
	};
}
