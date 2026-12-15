export type SiteBannerSnoozeDuration = '1h' | '1d' | '7d' | '30d' | 'forever';

export type BannerPreferences = {
	neverTranslateLanguages: string[];
	siteSnoozes: Record<string, number | null>;
};

export const BANNER_PREFERENCES_STORAGE_KEYS = {
	neverTranslateLanguages: 'banner:neverTranslateLanguages',
	siteSnoozes: 'banner:siteSnoozes',
} as const;

const HOUR_MS = 60 * 60 * 1000;

const SNOOZE_DURATION_MS: Record<Exclude<SiteBannerSnoozeDuration, 'forever'>, number> = {
	'1h': HOUR_MS,
	'1d': 24 * HOUR_MS,
	'7d': 7 * 24 * HOUR_MS,
	'30d': 30 * 24 * HOUR_MS,
};

export function normalizeLanguageKey(value: string): string | null {
	try {
		const [canonical] = Intl.getCanonicalLocales(value.trim());

		return canonical ? canonical.toLowerCase() : null;
	} catch {
		return null;
	}
}

export function snoozeExpiry(duration: SiteBannerSnoozeDuration, now: number): number | null {
	if (duration === 'forever') {
		return null;
	}

	return now + SNOOZE_DURATION_MS[duration];
}

export function parseBannerPreferences(raw: {
	neverTranslateLanguages?: unknown;
	siteSnoozes?: unknown;
}): BannerPreferences {
	const neverTranslateLanguages = Array.isArray(raw.neverTranslateLanguages)
		? [
				...new Set(
					raw.neverTranslateLanguages
						.filter((value): value is string => typeof value === 'string')
						.map((value) => normalizeLanguageKey(value))
						.filter((value): value is string => value !== null),
				),
			]
		: [];

	const siteSnoozes: Record<string, number | null> = {};

	if (typeof raw.siteSnoozes === 'object' && raw.siteSnoozes !== null) {
		for (const [origin, value] of Object.entries(raw.siteSnoozes)) {
			if (origin === '') {
				continue;
			}

			if (value === null) {
				siteSnoozes[origin] = null;
				continue;
			}

			if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
				siteSnoozes[origin] = value;
			}
		}
	}

	return { neverTranslateLanguages, siteSnoozes };
}

export function isLanguageSuppressed(preferences: BannerPreferences, language: string): boolean {
	const key = normalizeLanguageKey(language);

	return key !== null && preferences.neverTranslateLanguages.includes(key);
}

export function isSiteSuppressed(
	preferences: BannerPreferences,
	origin: string,
	now: number,
): boolean {
	const entry = preferences.siteSnoozes[origin];

	if (entry === undefined) {
		return false;
	}

	return entry === null || entry > now;
}

export function addNeverTranslateLanguage(
	preferences: BannerPreferences,
	language: string,
): BannerPreferences {
	const key = normalizeLanguageKey(language);

	if (key === null || preferences.neverTranslateLanguages.includes(key)) {
		return preferences;
	}

	return {
		...preferences,
		neverTranslateLanguages: [...preferences.neverTranslateLanguages, key],
	};
}

export function setSiteSnooze(
	preferences: BannerPreferences,
	origin: string,
	until: number | null,
): BannerPreferences {
	return {
		...preferences,
		siteSnoozes: {
			...preferences.siteSnoozes,
			[origin]: until,
		},
	};
}

export function pruneSiteSnoozes(preferences: BannerPreferences, now: number): BannerPreferences {
	const siteSnoozes: Record<string, number | null> = {};

	for (const [origin, value] of Object.entries(preferences.siteSnoozes)) {
		if (value === null || value > now) {
			siteSnoozes[origin] = value;
		}
	}

	return { ...preferences, siteSnoozes };
}
