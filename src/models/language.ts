export function normalizeLanguageTag(tag: string): string | undefined {
	try {
		const [canonical] = Intl.getCanonicalLocales(tag);

		return canonical === undefined ? undefined : canonical.toLowerCase();
	} catch {
		return undefined;
	}
}

export function resolveCatalogLanguage(
	tag: string,
	supportedLanguages: readonly string[],
): string | undefined {
	const normalizedTag = normalizeLanguageTag(tag);

	if (normalizedTag === undefined) {
		return undefined;
	}

	const normalizedCatalog = new Map<string, string>();
	for (const language of supportedLanguages) {
		const normalized = normalizeLanguageTag(language);
		if (normalized !== undefined) {
			normalizedCatalog.set(normalized, language);
		}
	}

	const exact = normalizedCatalog.get(normalizedTag);
	if (exact !== undefined) {
		return normalizedTag;
	}

	const primarySubtag = normalizedTag.split('-')[0];
	if (
		primarySubtag !== undefined &&
		primarySubtag !== normalizedTag &&
		normalizedCatalog.has(primarySubtag)
	) {
		return primarySubtag;
	}

	return undefined;
}
