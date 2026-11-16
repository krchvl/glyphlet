import { useSyncExternalStore } from 'react';

import type { SiteBannerSnoozeDuration } from '@/shared/banner-preferences';
import { PageBanner } from '@/widgets/page-banner';

import type { BannerStore } from './banner-store';
import type { BannerViewStore } from './banner-view-store';

export type BannerRuntimeActions = {
	onDetectedLanguageChange: (value: string) => void;
	onUserLanguageChange: (value: string) => void;
	onTranslate: () => void;
	onCancel: () => void;
	onRestore: () => void;
	onRetry: () => void;
	onClose: () => void;
	onNeverTranslateLanguage: () => void;
	onDontShowForSite: (duration: SiteBannerSnoozeDuration) => void;
	onLanguagePickerOpen: () => void;
};

export interface BannerRuntimeProps {
	visibility: BannerStore;
	view: BannerViewStore;
	actions: BannerRuntimeActions;
	overlayTarget: HTMLElement;
}

export function BannerRuntime({ visibility, view, actions, overlayTarget }: BannerRuntimeProps) {
	const visibilityState = useSyncExternalStore(
		visibility.subscribe,
		visibility.getSnapshot,
		visibility.getSnapshot,
	);
	const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);

	if (visibilityState === 'hidden') {
		return null;
	}

	return (
		<PageBanner
			detectedLanguage={state.sourceLanguage}
			userLanguage={state.targetLanguage}
			detectedLanguageOptions={state.sourceOptions}
			userLanguageOptions={state.targetOptions}
			onDetectedLanguageChange={actions.onDetectedLanguageChange}
			onUserLanguageChange={actions.onUserLanguageChange}
			onTranslate={actions.onTranslate}
			onClose={actions.onClose}
			onNeverTranslateLanguage={actions.onNeverTranslateLanguage}
			onDontShowForSite={actions.onDontShowForSite}
			onCancel={actions.onCancel}
			onRestore={actions.onRestore}
			onRetry={actions.onRetry}
			phase={state.phase}
			statusMessage={state.statusMessage}
			statusTone={state.statusTone}
			pairSupported={state.pairSupported}
			pairStatuses={state.pairStatuses}
			onLanguagePickerOpen={actions.onLanguagePickerOpen}
			overlayTarget={overlayTarget}
			className={visibilityState === 'exiting' ? 'gl-page-banner--exiting' : undefined}
		/>
	);
}
