export function isLanguageCompatible(segmentLang: string, requestedSource: string): boolean {
	const segmentPrimary = primarySubtag(segmentLang);
	const requestedPrimary = primarySubtag(requestedSource);

	if (segmentPrimary === null || requestedPrimary === null) {
		return true;
	}

	return segmentPrimary === requestedPrimary;
}

function primarySubtag(tag: string): string | null {
	let canonical: string;

	try {
		// The whole tag must be structurally valid before its primary subtag
		// counts: a malformed tag is unknown (never a conflict), and checking
		// only the primary subtag would let 'de-@@@' pass as German.
		canonical = Intl.getCanonicalLocales(tag.trim())[0] ?? '';
	} catch {
		return null;
	}

	const primary = canonical.split('-')[0]?.toLowerCase();

	if (!primary || !/^[a-z]{2,3}$/.test(primary)) {
		return null;
	}

	return primary;
}
