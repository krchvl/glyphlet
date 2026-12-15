import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';

import type { SiteBannerSnoozeDuration } from '@/shared/banner-preferences';
import { BannerPill, PageBanner } from '@/widgets/page-banner';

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

	const bannerRef = useRef<HTMLElement | null>(null);
	const [bannerHeight, setBannerHeight] = useState(0);

	const [bannerNode, setBannerNode] = useState<HTMLElement | null>(null);

	const handleBannerRef = useCallback((node: HTMLElement | null) => {
		bannerRef.current = node;
		setBannerNode(node);
		setBannerHeight(node === null ? 0 : node.offsetHeight);
	}, []);

	useLayoutEffect(() => {
		if (bannerNode === null) {
			return;
		}

		const measure = () => setBannerHeight(bannerNode.offsetHeight);

		measure();

		if (typeof ResizeObserver !== 'function') {
			return;
		}

		const observer = new ResizeObserver(measure);
		observer.observe(bannerNode);

		return () => observer.disconnect();
	}, [bannerNode]);

	const pillBelowBanner = visibilityState !== 'hidden' && state.pill !== null;

	return (
		<>
			{visibilityState !== 'hidden' && (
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
					hideStatus={state.statusHidden}
					bannerRef={handleBannerRef}
					pairSupported={state.pairSupported}
					pairStatuses={state.pairStatuses}
					onLanguagePickerOpen={actions.onLanguagePickerOpen}
					overlayTarget={overlayTarget}
					className={visibilityState === 'exiting' ? 'gl-page-banner--exiting' : undefined}
				/>
			)}

			{state.pill !== null && (
				<BannerPill
					message={state.pill.message}
					kind={state.pill.kind}
					closing={state.pill.closing}
					progress={state.pill.progress}
					style={
						pillBelowBanner
							? {
									top: `calc(var(--gl-space-4) + ${bannerHeight}px + var(--gl-space-2))`,
								}
							: undefined
					}
				/>
			)}
		</>
	);
}
