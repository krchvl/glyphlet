import { useState, useSyncExternalStore } from 'react';

import { PageBanner } from '@/widgets/page-banner';

import type { BannerStore } from './banner-store';
import {
	DEMO_DETECTED_LANGUAGE,
	DEMO_DETECTED_LANGUAGES,
	DEMO_RECENT_DETECTED_LANGUAGES,
	DEMO_RECENT_USER_LANGUAGES,
	DEMO_USER_LANGUAGE,
	DEMO_USER_LANGUAGES,
} from './demo-data';

export interface BannerRuntimeProps {
	store: BannerStore;
	overlayTarget: HTMLElement;
}

export function BannerRuntime({ store, overlayTarget }: BannerRuntimeProps) {
	const visibility = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
	const [detectedLanguage, setDetectedLanguage] = useState(DEMO_DETECTED_LANGUAGE);
	const [userLanguage, setUserLanguage] = useState(DEMO_USER_LANGUAGE);

	if (visibility === 'hidden') {
		return null;
	}

	return (
		<PageBanner
			detectedLanguage={detectedLanguage}
			userLanguage={userLanguage}
			detectedLanguageOptions={DEMO_DETECTED_LANGUAGES}
			userLanguageOptions={DEMO_USER_LANGUAGES}
			recentDetectedLanguages={DEMO_RECENT_DETECTED_LANGUAGES}
			recentUserLanguages={DEMO_RECENT_USER_LANGUAGES}
			onDetectedLanguageChange={setDetectedLanguage}
			onUserLanguageChange={setUserLanguage}
			onTranslate={store.hide}
			onClose={store.hide}
			onNeverTranslateLanguage={store.hide}
			onDontShowForSite={store.hide}
			overlayTarget={overlayTarget}
			className={visibility === 'exiting' ? 'gl-page-banner--exiting' : undefined}
		/>
	);
}
