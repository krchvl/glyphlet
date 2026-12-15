export type PageLifecycleOptions = {
	view: Window;
	sendHello: () => Promise<unknown>;
	dispose: () => void;
};

export function installPageLifecycle(options: PageLifecycleOptions): () => void {
	const onPageHide = (event: PageTransitionEvent) => {
		if (event.persisted) {
			return;
		}

		options.dispose();
	};

	const onPageShow = (event: PageTransitionEvent) => {
		if (!event.persisted) {
			return;
		}

		void options.sendHello();
	};

	options.view.addEventListener('pagehide', onPageHide);
	options.view.addEventListener('pageshow', onPageShow);

	return () => {
		options.view.removeEventListener('pagehide', onPageHide);
		options.view.removeEventListener('pageshow', onPageShow);
	};
}
