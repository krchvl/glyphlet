// The popup runs inside a browser window, so `currentWindow` resolves the same
// window the user invoked the extension from. `lastFocusedWindow` could differ
// while the popup itself holds focus in multi-window setups.
export type ActiveTabsQuery = (query: {
	active?: boolean;
	currentWindow?: boolean;
}) => Promise<Array<{ id?: number }>>;

const defaultTabsQuery: ActiveTabsQuery = (query) =>
	browser.tabs.query(query) as Promise<Array<{ id?: number }>>;

export type ResolvedActiveTab = { tabId: number } | { tabId: null };

export async function resolveActiveTab(
	tabsQuery: ActiveTabsQuery = defaultTabsQuery,
): Promise<ResolvedActiveTab> {
	const [tab] = await tabsQuery({ active: true, currentWindow: true });

	if (tab?.id === undefined) {
		return { tabId: null };
	}

	return { tabId: tab.id };
}
