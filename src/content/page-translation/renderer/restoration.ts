import type { RestorationStatus } from './renderer-types';
import { worstRestorationStatus } from './renderer-types';
import type { StructuredBuilder } from './structured-builder';
import type { TextApplicationEngine } from './text-application';

export type SegmentRestorationReport = {
	readonly segmentId: string;
	readonly status: RestorationStatus;
	readonly unrestorableSegmentIds: readonly string[];
};

export type RestorationReport = {
	readonly status: RestorationStatus;
	readonly segments: readonly SegmentRestorationReport[];
	readonly unrestorableSegmentIds: readonly string[];
};

export type RestorationExecutor = {
	restoreSegment: (segmentId: string) => SegmentRestorationReport;
	restoreAll: (segmentIds: readonly string[]) => RestorationReport;
	forgetSegment: (segmentId: string) => void;
	hasConflicts: () => boolean;
};

export function createRestorationExecutor(
	structured: StructuredBuilder,
	text: TextApplicationEngine,
): RestorationExecutor {
	const conflictedSegments = new Set<string>();

	function restoreSegment(segmentId: string): SegmentRestorationReport {
		if (conflictedSegments.has(segmentId)) {
			return { segmentId, status: 'conflicted', unrestorableSegmentIds: [segmentId] };
		}

		const structuredResult = structured.restoreSegmentTransactions(segmentId);
		const textResult = text.restoreTextSegment(segmentId);
		const status = worstRestorationStatus(structuredResult.status, textResult.status);
		const unrestorable = new Set<string>();

		for (const id of structuredResult.unrestorableSegmentIds) {
			unrestorable.add(id);
		}

		for (const id of textResult.unrestorableSegmentIds) {
			unrestorable.add(id);
		}

		if (status === 'conflicted') {
			conflictedSegments.add(segmentId);
			unrestorable.add(segmentId);
		}

		return { segmentId, status, unrestorableSegmentIds: [...unrestorable] };
	}

	function restoreAll(segmentIds: readonly string[]): RestorationReport {
		const segments: SegmentRestorationReport[] = [];
		const unrestorable = new Set<string>();
		let status: RestorationStatus = 'not-applied';

		for (const segmentId of [...segmentIds].reverse()) {
			const report = restoreSegment(segmentId);
			segments.push(report);

			status = worstRestorationStatus(status, report.status);

			for (const id of report.unrestorableSegmentIds) {
				unrestorable.add(id);
			}
		}

		return { status, segments, unrestorableSegmentIds: [...unrestorable] };
	}

	function forgetSegment(segmentId: string): void {
		conflictedSegments.delete(segmentId);
	}

	function hasConflicts(): boolean {
		return conflictedSegments.size > 0;
	}

	return { restoreSegment, restoreAll, forgetSegment, hasConflicts };
}
