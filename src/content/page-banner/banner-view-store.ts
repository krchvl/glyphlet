import type { LanguageOption } from '@/shared/languages';
import type { CatalogPairStatus } from '@/shared/messaging';
import type { PageBannerPhase, PageBannerStatusTone } from '@/widgets/page-banner';

export type BannerPillState = {
	message: string;
	kind: 'info' | 'success' | 'progress';
	closing: boolean;
	progress?: number;
};

export type BannerViewState = {
	phase: PageBannerPhase;
	statusMessage: string | null;
	statusTone: PageBannerStatusTone;
	statusHidden: boolean;
	pill: BannerPillState | null;
	sourceLanguage: string;
	targetLanguage: string;
	sourceOptions: LanguageOption[];
	targetOptions: LanguageOption[];
	pairStatuses: Record<string, CatalogPairStatus>;
	pairSupported: boolean;
};

export type BannerViewStore = {
	getSnapshot: () => BannerViewState;
	subscribe: (listener: () => void) => () => void;
	update: (patch: Partial<BannerViewState>) => void;
	dispose: () => void;
};

export function createBannerViewStore(initial: BannerViewState): BannerViewStore {
	let state = initial;
	const listeners = new Set<() => void>();

	return {
		getSnapshot: () => state,
		subscribe: (listener) => {
			listeners.add(listener);

			return () => listeners.delete(listener);
		},
		update: (patch) => {
			state = { ...state, ...patch };

			for (const listener of listeners) {
				listener();
			}
		},
		dispose: () => listeners.clear(),
	};
}
