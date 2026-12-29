# Testing

The Vitest suite runs under two projects declared in [`vitest.config.ts`](../vitest.config.ts). The split exists because per-file isolation dominates the runtime on machines with few cores.

## Why the suite is split

By default Vitest starts a fresh worker per test file. On a single-core machine that is the whole cost of the run: 164 files each paying worker startup and environment setup, with almost no time left for the tests themselves.

`isolate: false` reuses a worker across files and removes that cost, but then files share one environment and one module graph. Two kinds of suite cannot work under it:

- **`vi.mock` suites.** The mock registry is not reset between files, so a module another file already evaluated is never replaced. `src/background/ui/page-controls.test.ts` and `src/background/element-rules/register-element-rule-handlers.test.ts` assert on stubs of `@/shared/transport`, so they keep per-file isolation in the `isolated-mocks` project.
- **Everything else** runs in the `shared-worker` project with `isolate: false`.

Both projects declare their own `include`; a project without one scans `node_modules` for spec files.

## Guarantees the shared worker relies on

`isolate: false` means state a file leaves behind is visible to the next file in the same worker. Each suite still owns its cleanup, and [`vitest.setup.ts`](../vitest.setup.ts) adds the guarantees that per-file isolation used to provide:

| Reset                    | Reason                                                                                                                                                                                                   |
| :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vi.useRealTimers()`     | A suite that enables fake timers and returns without restoring them freezes the shared clock.                                                                                                             |
| `fakeBrowser.reset()`    | Stored browser data and installed listeners would otherwise carry over.                                                                                                                                  |
| `requestAnimationFrame`  | jsdom drives rAF from one internal timer stored in a private field. Fake timers write a fake id into it, and after `useRealTimers()` jsdom never schedules another frame, so rAF goes silent for the rest of the worker. Headless UI closes menus on a frame, which left later menus open. The setup installs a `setTimeout`-backed frame instead. |
| `documentElement.lang`   | Page language is read from the document, so a declared language would leak into the next file.                                                                                                            |
| URL                      | A `history.pushState` in one file changes the URL the next file resolves its site from.                                                                                                                   |

## Rules for new suites

- A suite that creates a runtime owning a `MutationObserver`, listeners, or timers must dispose it in `afterEach`. `content-wiring.test.ts` wraps the factory for this.
- A suite that replaces a `window` method must put the real one back. `history-hook.test.ts` captures the originals before any test stubs them.
- A suite that asserts on a call count shared across its own cases must compare against a value captured in the case, not against zero. `bergamot.integration.test.ts` does this for its engine counter.
- A suite that needs `vi.mock` cannot live in `shared-worker`; add it to `MOCKING_SUITES` in the config.

## Verifying order independence

Shared workers make order matter, so the suite is checked against shuffled order as well:

```sh
pnpm test --sequence.shuffle --sequence.seed=42
```

`pnpm test` runs files in a stable order; a shuffle failure means a suite depends on state from another file.
