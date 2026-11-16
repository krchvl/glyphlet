import { installHistoryHook } from '@/content/page-translation/history-hook';

// The MAIN-world history hook for SPA navigation detection. Injected on demand
// by the background together with the isolated content runtime. The page can
// read and tamper with this world, so the hook only signals URL changes — no
// commands or translation data cross into it.
export default defineUnlistedScript(() => {
	installHistoryHook();
});
