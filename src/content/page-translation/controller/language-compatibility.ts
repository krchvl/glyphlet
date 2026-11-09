// Minimal compatibility check between a segment's page-provided lang tag and
// the requested source language (page-translation.md §4). This is not language
// detection: only the primary subtag decides, region and script subtags are
// ignored, and invalid tags count as unknown rather than conflicting.
export function isLanguageCompatible(segmentLang: string, requestedSource: string): boolean {
	const segmentPrimary = primarySubtag(segmentLang);
	const requestedPrimary = primarySubtag(requestedSource);

	if (segmentPrimary === null || requestedPrimary === null) {
		return true;
	}

	return segmentPrimary === requestedPrimary;
}

function primarySubtag(tag: string): string | null {
	const normalized = tag.trim().toLowerCase();
	const primary = normalized.split('-')[0];

	if (!primary || !/^[a-z]{2,3}$/.test(primary)) {
		return null;
	}

	return primary;
}
