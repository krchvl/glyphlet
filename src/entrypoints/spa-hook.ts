import { DEFAULT_URL_CHANGE_EVENT_NAME } from '@/content/page-translation/controller/mutation-handler';

// The MAIN-world history hook for SPA navigation detection. Injected on demand
// by the background together with the isolated content runtime. The page can
// read and tamper with this world, so the hook only signals URL changes — no
// commands or translation data cross into it.
export default defineUnlistedScript(() => {
	installHistoryHook();
});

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
