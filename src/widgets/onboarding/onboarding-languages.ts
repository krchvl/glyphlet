import { capitalizeLanguageName, getLanguageInfo, pairKey } from '@/shared/languages';
import type { CatalogPairStatus } from '@/shared/messaging';
import { languagePairs } from '@/shared/onboarding';

// Every language the flow offers is named in itself, so the list reads the same
// whatever interface language the user just picked.
export function languageDisplayName(language: string): string {
	return capitalizeLanguageName(getLanguageInfo(language, language).nativeName);
}

// What one language costs: both directions against English, which is exactly
// what its tile installs.
export function languageBytes(
	language: string,
	pairStatuses: Record<string, CatalogPairStatus>,
): number | undefined {
	const sizes = languagePairs(language).map(
		(pair) => pairStatuses[pairKey(pair.sourceLanguage, pair.targetLanguage)]?.downloadBytes,
	);

	if (sizes.some((bytes) => bytes === undefined)) {
		return undefined;
	}

	return sizes.reduce<number>((sum, bytes) => sum + (bytes ?? 0), 0);
}
