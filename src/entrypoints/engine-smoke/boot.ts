// Dev-only diagnostics for the smoke page: reports page errors to the optional
// `report` query parameter before the main module (and its imports) run.
// TODO: Remove together with the engine smoke page.

const reportUrl = new URLSearchParams(window.location.search).get('report');

function report(message: string): void {
	if (reportUrl) {
		navigator.sendBeacon(reportUrl, message);
	}
}

window.addEventListener(
	'error',
	(event) => {
		const target = event.target as HTMLElement | null;
		const source =
			target && target.tagName
				? `${target.tagName.toLowerCase()}[${(target as HTMLScriptElement).src ?? ''}]`
				: 'window';
		report(`boot error (${source}): ${event.message ?? 'resource load failure'}`);
	},
	true,
);

window.addEventListener('unhandledrejection', (event) => {
	report(`boot rejection: ${String(event.reason)}`);
});

report('boot loaded');
