export type BannerVisibility = 'visible' | 'exiting' | 'hidden';

export type BannerStore = {
	getSnapshot: () => BannerVisibility;
	subscribe: (listener: () => void) => () => void;
	show: () => void;
	hide: () => void;
	finishHide: () => void;
	dispose: () => void;
};

type BannerStoreOptions = {
	exitDurationMs?: number;
	prefersReducedMotion?: () => boolean;
};

export function createBannerStore(
	initialVisible = true,
	options: BannerStoreOptions = {},
): BannerStore {
	const exitDurationMs = options.exitDurationMs ?? 400;
	const prefersReducedMotion =
		options.prefersReducedMotion ??
		(() =>
			typeof window !== 'undefined' &&
			window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true);
	let visibility: BannerVisibility = initialVisible ? 'visible' : 'hidden';
	let exitTimer: ReturnType<typeof setTimeout> | null = null;
	const listeners = new Set<() => void>();

	const emit = () => {
		for (const listener of listeners) {
			listener();
		}
	};

	const setVisibility = (next: BannerVisibility) => {
		if (visibility === next) {
			return;
		}

		visibility = next;
		emit();
	};

	const clearExitTimer = () => {
		if (exitTimer === null) {
			return;
		}

		clearTimeout(exitTimer);
		exitTimer = null;
	};

	const show = () => {
		clearExitTimer();
		setVisibility('visible');
	};

	const finishHide = () => {
		clearExitTimer();

		if (visibility === 'exiting') {
			setVisibility('hidden');
		}
	};

	const hide = () => {
		if (visibility !== 'visible') {
			return;
		}

		if (prefersReducedMotion()) {
			setVisibility('hidden');
			return;
		}

		setVisibility('exiting');
		exitTimer = setTimeout(finishHide, exitDurationMs + 100);
	};

	const dispose = () => {
		clearExitTimer();
		listeners.clear();
	};

	return {
		getSnapshot: () => visibility,
		subscribe: (listener) => {
			listeners.add(listener);

			return () => listeners.delete(listener);
		},
		show,
		hide,
		finishHide,
		dispose,
	};
}
