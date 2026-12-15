import {
	DEFAULT_HOOK_TEARDOWN_EVENT_NAME,
	DEFAULT_URL_CHANGE_EVENT_NAME,
} from './controller/mutation-handler';

// The MAIN-world history hook for SPA navigation detection. Injected on demand
// by the background together with the isolated content runtime. The page can
// read and tamper with this world, so the hook only signals URL changes — no
// commands or translation data cross into it.

const INSTALLED_FLAG = '__glyphletHistoryHookInstalled' as const;
const WRAPPED_MARKER = '__glyphletWrapped';

type HookedWindow = Window & { [INSTALLED_FLAG]?: boolean };

export type HistoryStateMethod = History['pushState'];

type WrappedMethod = HistoryStateMethod & { [WRAPPED_MARKER]?: true };

const HOOKED_METHOD_NAMES = ['pushState', 'replaceState'] as const;

type HookedMethodName = (typeof HOOKED_METHOD_NAMES)[number];

let installed: {
	originals: Record<HookedMethodName, HistoryStateMethod>;
	wrappers: Record<HookedMethodName, WrappedMethod>;
} | null = null;

export function installHistoryHook(): void {
	const hooked = window as HookedWindow;

	if (hooked[INSTALLED_FLAG]) {
		return;
	}

	hooked[INSTALLED_FLAG] = true;

	const originals = {} as Record<HookedMethodName, HistoryStateMethod>;
	const wrappers = {} as Record<HookedMethodName, WrappedMethod>;

	for (const name of HOOKED_METHOD_NAMES) {
		originals[name] = history[name] as unknown as HistoryStateMethod;
		wrappers[name] = wrapHistoryMethod(name, originals[name]);
		history[name] = wrappers[name];
	}

	installed = { originals, wrappers };

	document.addEventListener(DEFAULT_HOOK_TEARDOWN_EVENT_NAME, uninstallHistoryHook);
}

export function uninstallHistoryHook(): void {
	if (!installed) {
		return;
	}

	const { originals, wrappers } = installed;

	for (const name of HOOKED_METHOD_NAMES) {
		// The page can replace our wrapper or copy its marker, so only an exact
		// identity match restores the original method.
		if (history[name] === wrappers[name]) {
			history[name] = originals[name];
		}
	}

	document.removeEventListener(DEFAULT_HOOK_TEARDOWN_EVENT_NAME, uninstallHistoryHook);
	delete (window as HookedWindow)[INSTALLED_FLAG];
	installed = null;
}

function wrapHistoryMethod(name: HookedMethodName, original: HistoryStateMethod): WrappedMethod {
	const wrapper = function wrappedHistoryMethod(
		this: History,
		data: unknown,
		unused: string,
		url?: string | URL | null,
	): void {
		const result = original.call(this, data, unused, url);
		document.dispatchEvent(new CustomEvent(DEFAULT_URL_CHANGE_EVENT_NAME));
		return result;
	} as WrappedMethod;

	Object.defineProperty(wrapper, WRAPPED_MARKER, { value: true, enumerable: false });

	return wrapper;
}
