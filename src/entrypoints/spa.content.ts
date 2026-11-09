import { DEFAULT_URL_CHANGE_EVENT_NAME } from '@/content/page-translation/controller/mutation-handler';

export default defineContentScript({
	matches: ['*://*.google.com/*'],
	world: 'MAIN',
	runAt: 'document_start',
	main() {
		installHistoryHook();
	},
});

// Content scripts run in the ISOLATED world and cannot observe History API
// calls made by page JavaScript (compatibility.md). This MAIN-world hook only
// dispatches a contentless DOM event after a successful state change; the
// isolated controller reads location.href itself and owns every decision.
const INSTALLED_FLAG = '__glyphletHistoryHookInstalled' as const;

type HookedWindow = Window & { [INSTALLED_FLAG]?: boolean };

function installHistoryHook(): void {
	const hooked = window as HookedWindow;

	if (hooked[INSTALLED_FLAG]) {
		return;
	}

	hooked[INSTALLED_FLAG] = true;

	history.pushState = wrapHistoryMethod('pushState');
	history.replaceState = wrapHistoryMethod('replaceState');
}

type HistoryStateMethod = History['pushState'];

function wrapHistoryMethod(name: 'pushState' | 'replaceState'): HistoryStateMethod {
	const original = history[name] as unknown as (
		this: History,
		data: unknown,
		unused: string,
		url?: string | URL | null,
	) => void;

	return function wrappedHistoryMethod(
		this: History,
		data: unknown,
		unused: string,
		url?: string | URL | null,
	): void {
		const result = original.call(this, data, unused, url);
		document.dispatchEvent(new CustomEvent(DEFAULT_URL_CHANGE_EVENT_NAME));
		return result;
	} as HistoryStateMethod;
}
