import 'fake-indexeddb/auto';
import { afterEach, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

// jsdom drives `requestAnimationFrame` from one internal rendering timer that it stores in a
// private field. While fake timers replace `setTimeout`, that field records a fake id, and after
// `useRealTimers()` it stays non-empty, so jsdom never schedules another frame and rAF goes silent
// for the rest of the worker's life. Headless UI closes menus on a frame, which is why a shared
// worker left later menus open. A frame backed by `setTimeout` keeps the same ~60 Hz cadence
// without depending on that internal slot.
if (typeof window !== 'undefined') {
	window.requestAnimationFrame = (callback) =>
		setTimeout(() => callback(performance.now()), 1000 / 60) as unknown as number;

	window.cancelAnimationFrame = (handle) => clearTimeout(handle);
}

// With `isolate: false` a worker keeps one environment across test files, so anything a test leaves
// behind is visible to the next file: stored browser data, a frozen clock, a declared page
// language, a URL after a history push. Isolated runs hide this because every file gets a fresh
// environment. Each suite still owns its own cleanup; these are the guarantees the shared worker
// relies on.
afterEach(() => {
	vi.useRealTimers();
	fakeBrowser.reset();

	if (typeof document === 'undefined') {
		return;
	}

	document.documentElement.lang = '';

	if (window.location.href !== 'http://localhost:3000/') {
		window.history.replaceState({}, '', '/');
	}
});
