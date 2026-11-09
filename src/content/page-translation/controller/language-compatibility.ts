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
