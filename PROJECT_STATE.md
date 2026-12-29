# Project State

Last updated: 2026-12-29.

## 1. Current Product

Glyphlet is a preview browser extension for local webpage translation and typed or pasted text translation in its popup, powered by Bergamot. The implementation includes the translation pipeline, model lifecycle, dictionaries, and popup settings. Current work is validation, reliability, compatibility, and release preparation, rather than initial architecture design.

Selected-text activation and its contextual UI are planned, not implemented. The supported alternative is entering text in the popup. Page translation has one rendering mode, Translated; there is no bilingual webpage mode.

Start with the [README](README.md), [usage guide](docs/usage.md), and [documentation index](docs/README.md). Requirements can include planned work; verify implementation against source before changing status.

## 2. Implemented Components

| Component           | Current implementation                                                                                                                       | Owning documentation                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Browser integration | Chromium MV3 service worker with offscreen hosting; Firefox MV3 background event page                                                        | [Compatibility](docs/compatibility.md)                             |
| Messaging           | Typed and runtime-validated contracts, sender policies, transport recovery, tab/frame/document addressing                                    | [Protocol](docs/protocol.md), [transport](docs/transport.md)       |
| Background          | Service composition, routing, document sessions, translation coordination, model and dictionary services                                     | [Background](docs/background.md)                                   |
| Translation engine  | Packaged pinned JS/WASM, EngineHost lifecycle, model loading, cancellation, one sequential queue per Worker                                  | [Bergamot](docs/bergamot.md)                                       |
| Model lifecycle     | Bundled catalog, direct/pivot routes, on-demand download, size/SHA-256 checks, staging-and-commit installation, operation recovery, deletion | [Models](docs/models.md)                                           |
| Page translation    | Discovery, segmentation, bounded scheduling, mutation handling, stale-result rejection, structured rendering, conflict-aware restoration     | [Page translation](docs/page-translation.md)                       |
| Frame coordination  | Aggregate tab controls over accessible child-document controllers, targeted injection and navigation/session checks                          | [Content](docs/content.md), [compatibility](docs/compatibility.md) |
| Dictionaries        | Built-in pair sets, pair-specific replacement rules, named user dictionaries bound to one pair, snapshot fingerprints                          | [Dictionaries](docs/dictionaries.md)                               |
| Element exclusions  | Per-origin CSS-selector rules in `storage.local`, a Shadow-DOM element picker with selector generation, and a policy merged into discovery and rescans | [Page translation](docs/page-translation.md), [content](docs/content.md) |
| Localization        | Typed message catalogs for seven locales, browser-resolved interface language with a Settings override, and message descriptors on the wire | [Localization](docs/i18n.md)                                      |
| Popup               | Text translation, compact page offer, full-surface page controls, language pickers, themes, menu sections, and a first-run flow            | [UI](docs/ui/README.md)                                            |
| Security controls   | Message and sender validation, sanitizer allowlist, marker validation, DOM identity checks, pinned dependency and resource verification      | [Security](docs/security.md)                                       |

Chromium retains the lazy pool of up to two EngineHost Workers introduced on 2026-12-08; Firefox retains a single Worker. Pool behavior does not remove the sequential queue constraint within each Worker. TranslationService executes a pivot as two sequential model translations under one usage lease.

## 3. User-Facing Behavior

- A fresh installation opens a first-run flow in the popup: Welcome, interface language (System or one of the seven locales, each named in its own language), theme (System/Light/Dark with the shared mini-preview), starter languages, and Done. The flow is not dismissible and replaces the popup until its last step; the translator stays mounted and inert behind it. The starter step preselects the chosen interface language, offers the seven languages that have models in both directions against English as priced tiles, and allows any other catalog language to be added through the shared picker. Finishing clears `settings:onboardingPending` and, if languages were selected, starts the missing models in both directions against English, reported as one island row naming the number of languages; a failed start does not keep the user in the flow. `runtime.onInstalled` sets the flag only for reason `install`, so updates never show it, and the popup shows the flow the next time it opens if the browser refused to open it on install.
- Popup text translation accepts up to 5,000 UTF-16 code units and uses a 400 ms typing debounce. The source and last successful result persist locally.
- Page controls live entirely in the extension popup. A compact launcher above the text translator opens a full-surface page screen with an independent language pair, Translate, Cancel, Restore, and site preferences; reopening the popup always starts on that launcher. Text translations that run longer than 300 ms, model downloads, page preparation, and translation or download failures appear in a shared top-center progress island that shows progress and errors only; startup, theme-change and interface-language-change splashes retain their progress bars. A finished interface-language change is the island's one completion report: it names the new language, then hides itself.
- Closing or hiding the popup does not cancel accepted page work. The nonvisual content coordinator owns pending preparation/download/start intent; document controllers own DOM state.
- Automatic offers compare declared page language with browser UI language, honor exclusions, and attempt to open the popup once per origin per browser session in the active tab and focused window. The offer's expansion belongs to the one popup session it opened, including SPA navigations of that document; later manual openings start on the compact launcher. Hiding the offer persists across pages and browser sessions and suppresses later automatic offers.
- An accepted successful manual site translation remembers its origin and pair. Later matching-language pages translate automatically; the per-site switch can store an explicit opt-out that later manual translation does not reverse.
- Automatic-offer exclusions and site automatic translation are separate controls. Manual page translation remains available when offers are suppressed.
- Missing language resources download when translation is requested. Changing a language preference alone starts no download. The Models section manages installed/downloading pairs, opens per-model details, and offers an explicit Add models action that downloads a chosen pair's models before its first translation.
- User dictionaries hold word → translation entries and are bound to a language pair chosen at creation, independent of the current translation pair; the section lists dictionaries of every pair. Their words apply only to that pair; switching a dictionary off removes its words from the active set without deleting them, and deleting it removes them.
- Built-in dictionaries open into a word list where shipped words can be overridden or removed from the list, and custom pair-specific words can be added, edited, or removed; removing an override restores the shipped wording.
- The page screen's Excluded elements block stores CSS-selector rules per site origin, independent of language pairs and dictionaries. Select element starts a temporary page picker (top frame only) that shows the candidate selector, its match count and every match; right-clicking an element pins the selection so it survives further hovering, any further right-click unpins it, holding Alt (Option on macOS) steps through a covering layer to the content beneath, and a left click on any element, or the panel's Save, stores that element's rule and reopens the popup on the page screen. A rule can be disabled, re-enabled or deleted. Rule changes on a translated page restore and re-translate it with the same pair. Each document applies only the rules of its own origin.
- Settings, Dictionary, Excluded elements, Models, Privacy, About, and Help are popup menu sections. There is no separate options page or injected page banner.
- The popup's own interface follows the browser's UI language (`en`, `ru`, `de`, `es`, `fr`, `it`, or `zh-CN`) by default and can be overridden in Settings (System or one of the seven locales); the choice is stored locally and also applies to the element picker. A language change is covered by the splash and confirmed in the progress island. The extension name and description follow the browser language through `_locales`. Translation languages are selected independently.
- System, Light, and Dark are implemented. Privacy provides separate confirmation actions for clearing page-translation preferences and saved typed text.

See the [usage guide](docs/usage.md) for workflows and the [popup specification](docs/ui/mockup-spec.md) for state and navigation rules.

## 4. Validation Evidence and Limits

Configured browser minimums are Chrome 127 and Firefox Desktop 149 in `wxt.config.ts`. They are targets, not proof of exact minimum-version testing.

| Area                           | Recorded evidence                                                                                                                                                    | Remaining limits                                                                                          |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Chromium page controls         | Live smoke covered automatic opening, real resource download, popup closure during download, translation, reopening, restoration, Hide/reopen, and light/dark layout | Not every site or browser version; site automatic translation still needs its dedicated live matrix       |
| Popup media, 2026-12-17        | Actual English-to-Spanish and Spanish-to-English text translation; stable light/dark text views, page offers, and expanded page controls                             | Captured from the production Chromium build at application commit `6eb14b0`; these are not Firefox checks |
| Firefox Desktop 159            | Engine/protocol smoke, automatic opening, real translation and restoration through an extension test tab                                                             | Actual popup-control clicks and Firefox 149 specifically remain unverified                                |
| Accessible iframes             | Chromium and Firefox 159 translated/restored same-origin, cross-origin, `srcdoc`, `about:blank`, and dynamic child documents                                         | Combined current popup/iframe workflow, BFCache, and revocation matrices remain incomplete                |
| Recent DOM coverage correction | Regression coverage for visible aria-hidden text, excluded children, decreasing marker fallback, node identity/listeners, and restoration                            | Live browser verification of that correction remains pending                                              |
| Localization                   | Catalog parity in every locale (keys, plural categories, placeholders, leftover English), unused-key scan, boundary and manifest checks, and literal checks for JSX text and accessible names | Catalog wording is not reviewed by a native speaker; the language switch itself is verified in Chromium MV3, but no full workflow run has been done in a non-English interface |

Existing automated suites cover messaging, transport, sender policy, background composition, model lifecycle/recovery, Worker/EngineHost queues, DOM reconstruction/restoration, dictionaries, and popup interactions. Real-engine suites require fetched fixtures and otherwise skip. CI runs checks and both browser builds, plus a dedicated integration job with fetched artifacts. These statements describe existing coverage, not a new full-suite run during this documentation update.

Detailed evidence and dated limitations belong in [compatibility](docs/compatibility.md), [Bergamot](docs/bergamot.md), [content](docs/content.md), and [technical risks](docs/technical-risks.md). Media provenance and refresh procedures are in [docs/media](docs/media/README.md).

## 5. Constraints and Unfinished Work

- Keep page/typed text on device. Downloaded models are data; executable engine code is packaged.
- Keep Content Scripts responsible for DOM interaction and the engine in its established Worker/EngineHost contexts.
- Preserve original nodes/content and reject stale results. Never distribute translations across text nodes using heuristic matching or insert untrusted HTML.
- Ambiguous blocks stay original; restoration must not overwrite unrelated page or user changes.
- Resource installation uses staging-and-commit. Download resumability is not guaranteed; interrupted operations may restart from the beginning.
- Content-based language detection, selected-text interaction, Shadow DOM translation, remote catalog refresh, and a configured mirror remain future work.
- Pair-specific dictionary replacement inside partially matching sentences, HTML dictionary application, and dictionary import/export remain unimplemented.
- Element exclusion rules are picked in the top document only; excluding content inside a same-origin frame needs a rule created on that frame document's own origin. No live-browser verification of the picker has been recorded yet.
- Localized catalogs are structurally enforced, but their wording is not reviewed by native speakers, and no locale other than English has been exercised in a live browser (R-36). The interface-language override is stored locally and read by the popup and element picker; the extension name and description still follow the browser language, and no shipped locale is right-to-left.
- The first-run flow was walked in headless Chromium with the built extension: `runtime.onInstalled` wrote the pending flag, every step fit the fixed 420×440 popup without scrolling in all six non-English locales plus English, extras were added through the picker, and finishing cleared the flag and started the pack, which the progress island reported as one row naming the language count. Not exercised live: the `action.openPopup` call itself (headless has no focused window), the real model download beyond its start, Firefox (which rejects `action.openPopup` without a focused window more often than Chrome, so the pending-flag fallback matters most there), and the flow under a screen reader.
- Chromium depends on a CDN-specific User-Agent request-header rule for Mozilla resource downloads; the distribution risk remains documented in R-17.
- Glyphlet's own application code is MIT-licensed, except where a file states otherwise. Third-party license obligations and bundled notices remain mandatory.

## 6. Current Priorities

1. Complete actual Firefox popup and exact minimum-version browser checks.
2. Validate site automatic translation and the combined popup/iframe workflow in live browsers.
3. Complete lifecycle, permission-revocation, navigation, and restoration matrices.
4. Maintain regression coverage for model operations, stale asynchronous results, DOM preservation, and sanitization.
5. Resolve the remaining product decisions and release requirements in [technical risks](docs/technical-risks.md) and [licensing](docs/license.md).

## 7. Maintenance

Keep this file a concise implementation snapshot. Put detailed contracts in their owning documents, dated benchmarks in `docs/benchmarks/`, and visual capture procedures in `docs/media/`. Update affected documentation when behavior changes, distinguish recorded checks from planned validation, and follow [AGENTS.md](AGENTS.md).
