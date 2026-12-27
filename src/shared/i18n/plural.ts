// `Intl.PluralRules` maps a count to a CLDR category, and a locale's plural
// categories are exactly the keys its catalog must provide. Using the platform
// rules keeps Russian `one/few/many` correct without a per-language algorithm.
export function selectPluralCategory(
	locale: string,
	count: number,
	categories: readonly string[],
): string {
	const selected = new Intl.PluralRules(locale).select(count);

	return categories.includes(selected) ? selected : 'other';
}

export function pluralCategoriesFor(locale: string): string[] {
	return [...new Intl.PluralRules(locale).resolvedOptions().pluralCategories].sort();
}
