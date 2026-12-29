import { capitalizeLanguageName, getLanguageInfo, pairKey } from '@/shared/languages';
import type { CatalogPairStatus } from '@/shared/messaging';
import { starterPackPairs } from '@/shared/onboarding';
import type { StarterPackLanguage } from '@/shared/onboarding';

// Every language the flow offers is named in itself, so the list reads the same
// whatever interface language the user just picked.
export function languageDisplayName(language: string): string {
	return capitalizeLanguageName(getLanguageInfo(language, language).nativeName);
}

// What one starter language costs: both directions against English, which is
// exactly what its tile installs.
export function starterLanguageBytes(
	language: StarterPackLanguage,
	pairStatuses: Record<string, CatalogPairStatus>,
): number | undefined {
	const sizes = starterPackPairs(language).map(
		(pair) => pairStatuses[pairKey(pair.sourceLanguage, pair.targetLanguage)]?.downloadBytes,
	);

	if (sizes.some((bytes) => bytes === undefined)) {
		return undefined;
	}

	return sizes.reduce<number>((sum, bytes) => sum + (bytes ?? 0), 0);
}
