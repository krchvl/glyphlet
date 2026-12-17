# Project State

> Last updated: 2026-12-16. Page translation controls use a full-surface popup screen above the text translator, with a white close icon replacing the header menu button and a compact centered island for reopening; the website banner and all floating pills were removed. A nonvisual document coordinator keeps preparation/download/start alive after popup closure, while the background offers translation once per origin per browser session in the focused active tab. Settings can disable automatic offers; existing language/site exclusions are preserved. A manual translation is remembered per origin (`page:autoTranslateSites`) and later pages of that site in the same source language start translation on their own; the page screen exposes this as a per-site switch whose off state is an explicit opt-out. Chrome minimum is 127 and Firefox Desktop minimum is 149. Live Chromium smoke passed auto-open, resource download, popup closure during download, translation, reopening and restoration. The page screen additionally passed light/dark layout checks, Hide/reopen, text preservation, keyboard focus, nested language-picker dismissal, translation while hidden and restoration. Firefox Desktop 159 smoke passed auto-open and the same page-control protocol through a test extension tab, including real translation and restoration; popup-card clicks in Firefox and exact minimum-version runs remain unverified. Site auto-translation has unit coverage only; live browser smoke is pending.
> Iframe integration: accessible child documents retain their local translation controllers. Popup state, cancellation and restoration use the aggregate background tab coordinator; combined live-browser verification is pending. Earlier iframe-only smokes are recorded in `docs/compatibility.md`.
> Earlier milestone: Chromium retains the lazy two-worker EngineHost pool from 2026-12-08; Firefox retains one worker.
> Coverage correction (2026-12-17): visible aria-hidden text is eligible; inline wrappers containing excluded children become local run containers, preserving icons/code/styles while translating eligible descendants. Marker failures can split fallback children again only with strictly decreasing marker counts. Popup partial-result presentation is unchanged. Regression tests cover translation, node identity, event listeners, restoration and bounded repeated rejection; live-browser verification of this correction is pending. See page-translation.md and technical-risks.md.

## 1. Project Overview

**Glyphlet** is a browser extension for translating web pages and selected text locally using lightweight machine translation models powered by Bergamot.

The primary goal is to provide convenient translation without sending page content to external translation services.

### Core Principles

- Local-first translation and user privacy.
- Minimal and unobtrusive user interface.
- Automatic management of translation models.
- Clear separation between browser integration, translation logic, and UI.
- Maintainable architecture with support for Chrome and Firefox.
- Avoid exposing internal technical complexity to the user.

## 2. Current Development Phase

The project has an established product concept, architectural specifications, technical constraints, and initial UI documentation.

The current known focus is transitioning from architectural specification and design into implementation and validation of the MVP.

Do not assume that a documented feature is already implemented. Verify the current source code before reporting implementation status.

## 3. Documented Architecture

The following architectural areas have been specified in the project documentation:

| Area | Documentation |
|---|---|
| Requirements | `docs/requirements.md` |
| Browser compatibility | `docs/compatibility.md` |
| Internal messaging protocol | `docs/protocol.md` |
| Bergamot integration | `docs/bergamot.md` |
| Translation models | `docs/models.md` |
| Page translation | `docs/page-translation.md` |
| Dictionaries | `docs/dictionaries.md` |
| Security and privacy | `docs/security.md` |
| Licensing | `docs/license.md` |
| Technical risks | `docs/technical-risks.md` |

### Main Architectural Decisions

- Chrome uses a Manifest V3 background service worker as the coordinator.
- Chrome hosts the translation engine through an Offscreen Document.
- Bergamot runs inside a Web Worker.
- Firefox uses background scripts or an Event Page, with its own runtime-specific integration.
- Content scripts handle page DOM access, text segmentation, rendering, scheduling, and translation output caching.
- Translation logic is separated from browser-specific integration.
- Model lifecycle management is separated from translation execution.
- IndexedDB stores model files; browser local storage stores user preferences.
- Translation requests are processed sequentially per Bergamot Worker; in Chromium up to two workers may run behind an EngineHost pool (`docs/bergamot.md` §15.8).

These decisions are documented specifications, not independent confirmation of the current implementation.

## 4. Product and UI State

The agreed UI direction is a minimal browser-extension interface.

### Popup

The popup is the primary control interface.

Its main responsibilities are:

- Select source and target languages.
- Start page translation.
- Restore the original page when translation is active.
- Display relevant errors and actionable states.

The popup has typed-text translation, the current-page screen, and Settings/Models/Privacy/Dictionary/About/Help sections. Typed text and its last successful translation persist locally. All language pickers hide the popup header while open. Page controls reuse the text translator’s LanguageChip and searchable picker with independent language values and show preparation, downloading, translation, error and restore states inline. The UI merges full and partial results with applied content into “Page translated”; partial runs without applied content remain ready to translate. The page screen shows the current tab’s favicon beside its domain, with a globe fallback; favicon rendering has unit coverage but no live browser verification. The status island reopens the page screen; automatic proposals show it, manual opening restores the current document's screen preference. Hiding it preserves text translation and does not cancel page work. All floating pills and injected page controls are removed.

The nonvisual coordinator in `src/content/page-control/` owns pending page intent; closing the popup does not cancel it. The existing controller owns DOM state. Automatic proposals compare declared page language with browser UI language, respect existing preferences, and use session origin deduplication. The popup's default-on auto-offer switch never disables manual translation. The first accepted manual translation on an origin is remembered in `storage.local` (`page:autoTranslateSites`) with its source/target pair; subsequent documents of that origin whose declared language matches the remembered source start translating on their own once their runtime transport is running (hidden tabs wait for first activation). Mismatched languages and explicit opt-outs stay untranslated. The page screen carries a per-site automatic-translation switch; turning it off stores an explicit opt-out that a later manual translation does not reverse, and Privacy's clear action clears the map. See `content.md` §6.1 and `protocol.md` §6.8.

### Page Translation Rendering

Page translation has one user-facing mode: **Translated**. Eligible logical blocks are replaced in place; supported inline markup and links are handled through constrained Bergamot HTML processing and identity-preserving DOM reconstruction. Block-level content inside an inline wrapper, such as a whole-card link (`<a><div><p>…</p></div></a>`), becomes its own run container: the wrapper's inline serialization is dropped, and the wrapper node stays untouched in the DOM, so linked card headings are translated without cloned anchors.

Segments whose output cannot be mapped unambiguously to their original elements remain unchanged. There is no Bilingual mode or adjacent-translation fallback.

Scheduling backpressure is lossless (2026-11-16): the scheduler queue keeps its limits (segment count, queued characters, subscribers per merged operation) but never drops on overflow — the controller holds overflowing segments in a pending pool and re-offers them as operations settle, re-validating each against the registry; cancellation (stop, restore, navigation) clears the pool before cancelling the scheduler. Runs crossing non-serializable inline elements (`var`, `dfn`, custom elements) and inline subtrees abandoned at block boundaries are structurally conflicted at discovery, counted in `counts.skipped`, and reported through the partial-translation status; rescans skip containers whose region intersects renderer-owned content, so rebuilt DOM is never re-segmented (technical-risks.md R-23). The 2026-11-26 live re-check closed the two dominant sources of those conflicts: `cite` joined the serializer allowlist (so Wikipedia reference-list entries translate and the sanitizer accepts one more inert tag — security.md §4.2) and metadata elements (`base`, `link`, `meta`) moved to a new `TRANSPARENT_ELEMENTS` table that discovery skips outright, because the exclusion set is a run boundary and would fragment every Parsoid-annotated paragraph (page-translation.md §2.3).

The full page translation flow remains wired through the PageTranslationController. The popup is now its user-facing trigger through the document coordinator. Previous banner smoke checks describe historical UI and do not verify the new popup workflow.

### UI Constraints

- Do not expose model names, WASM details, or internal implementation states.
- Do not require users to manually download or manage translation models.
- Load required resources when translation is requested.
- Do not expose technical model-download progress.
- Keep the popup compact and avoid unnecessary interface elements.
- Use System theme by default, with Light and Dark options.

UI documentation:

- `docs/ui/README.md`
- `docs/ui/design-system.md`
- `docs/ui/mockup-spec.md`

## 5. Implementation Status

The following table describes the status established by project documentation. It must not be interpreted as a code-level implementation audit.

| Component | Specification status | Implementation status |
|---|---|---|
| Browser integration | Documented | To be verified |
| Messaging protocol | Documented | Shared contracts implemented in `src/shared/messaging/` (typed envelopes, `RequestMap`/`EventMap`, errors, runtime validation including response payloads, protocol versioning; unit-tested). Transport layer implemented in `src/shared/transport/` (channel abstraction, Chrome/Firefox messaging adapters with delivery-failure classification, runtime + test channels, correlation, timeouts, cancellation, cleanup, delivery recovery with a bounded retry policy restricted to retry-safe request types; unit-tested, see `docs/transport.md`). Background runtime implemented in `src/background/` (BackgroundController lifecycle with idempotent start and async destroy with an `onDestroy` hook, MessageRouter owning the background transport, handler registration, and event publishing; engine and model handlers registered through the extension point; unit-tested, see `docs/background.md`). TranslationService implemented in `src/background/translation/` (issues #47, #60): ordered route-candidate resolution on the background (identity short-circuit, direct first, then pivots; no candidate → `UNSUPPORTED_ROUTE`, missing models → `MODEL_NOT_FOUND` without implicit downloads), usage leases held across both pivot models and the whole translation, engine initialization and per-model loading, direct routes as one and pivot routes as two sequential single-model worker translations correlated by the envelope requestId, per-leg and overall dictionary application, HTML structure verification after each leg, cancellation targeting only the active child request with a bounded recent-cancellation memory and re-applied racing cancels; the handler registration module is wired behind the router (issue #52): segment and page translation flows are reachable through the page banner and the popup text translation. Content script runtime implemented in `src/content/` (ContentController owning the content transport, typed requests to Background, incoming handler registration, event subscription, automatic delivery recovery after background unavailability, idempotent start; unit-tested, see `docs/content.md`). Page translation discovery and segmentation implemented in `src/content/page-translation/` (issue #50): element policy tables, TreeWalker discovery into flat token runs with language-state splitting and structural-conflict flags, whitespace-normalizing serializer with explicit `text`/`html` payloads and opaque reference markers, oversized splitting at sentence boundaries, and an immutable generation-based segment registry; wired to the content entrypoint through the page translation controller (issue #52); browser-level visibility and language behavior are covered by the live Chrome/Firefox smokes (see `docs/content.md` §7). The renderer and restoration are implemented in `src/content/page-translation/renderer/` (issue #51): DOMPurify 3.4.17 sanitizer with the validated `security.md` §4.2 configuration, structural validation of sanitized output (markers, tag parity, nesting), plain-text application through per-node span records in original-value coordinates (multi-node segments require adjacent ranges), identity-preserving structured rebuild via a build/commit split with journaled rollback and canonical per-parent range records, and conflict-aware restoration with terminal conflict decisions and per-parent partial restoration; the controller verifies registry generation, acceptance epoch, and language metadata before `apply()`, and marker preservation through the pinned engine's HTML mode is verified by an en-es integration test. EngineHost context lifecycle management implemented (compatibility.md §4.3; see `docs/bergamot.md` §15); the offscreen bridge accepts only extension-internal senders via a channel-level guard. Operation recovery orchestration implemented inside the ModelManager (`docs/protocol.md` §11.3). Handlers receive a request context with the envelope `requestId` and the normalized browser-provided sender (`docs/transport.md` §3), and send options can carry an explicit requestId for cross-request correlation. Sender authorization is enforced by a fail-closed per-request-type sender policy at the transport boundary (`src/background/sender-policy.ts`): `engine.initialize`/`engine.dispose`/`engine.status` and `model.download`/`model.cancelDownload`/`model.delete` accept only extension-internal senders, `model.check`/`model.operation.status` stay open to content scripts, and the background router cannot be created without a policy. The TranslationService handlers are registered behind the router (issue #52): `translation.start`/`translation.cancel` accept content script senders only (`isContentScriptSender`), `translation.restore` accepts extension-internal senders and is forwarded to the addressed tab/frame with the content verdict relayed unchanged. Background→Content delivery is implemented as tab/frame addressing in `src/shared/transport/tab-routing.ts` (issue #49): `createTabTransport` composes the transport core over an explicit-`frameId` `tabs.sendMessage` channel (send-only `OutboundTransport`, target/payload consistency checks, delivery-failure classification shared with the runtime adapters in `channels/delivery-failures.ts` — a confirmed missing tab is non-retryable `unknown`, a missing receiver on an existing tab stays retryable `context-unavailable`); content scripts receive targeted requests and events through the existing runtime channel. Document-level addressing (`documentId`) and targeted iframe injection are implemented through the tab coordinator (2026-12-15); `translation.progress` publishing remains deferred (no consumer yet). |
| Bergamot integration | Documented | Worker implemented in `src/engine/` (message protocol, engine runtime, model registry, sequential translation queue, worker entrypoint; unit-tested, runtime integration test with the pinned real engine, dev-only smoke page). EngineHost implemented in `src/engine/host/` (state machine, single-flight init with dispose barriers, worker monitoring and fresh-worker recovery, worker-command timeouts) with browser adapters in `src/background/engine/` (Chrome Offscreen Document hosting with lazy creation, discovery and delivery-failure recovery; Firefox in-process hosting) and an offscreen entrypoint bridging `engine.*` over the transport; unit-tested plus a real-engine integration test (see `docs/bergamot.md` §15). Chrome offscreen and Firefox event-page paths verified manually in the packed extensions (2026-11-01, `bergamot.md` §14.1). Engine is pinned to Bergamot Translator v0.6.0 with a verified glue/WASM pair (see `docs/bergamot.md` §14). EngineHost model operations implemented (issue #47): `loadModel`/`unloadModel`/`translate`/`cancelTranslation` with revision-aware loaded-model tracking (truthful `loadedModelIds`), late-response reconciliation after a timed-out load, self-healing unload/load so host and worker registries cannot desync into leaks or blocked revision updates, and single-flight per-model loading with a re-check under the lock so concurrent loads reuse the completed one instead of unloading a model from under an active translation, an injected engine-context model file reader so model bytes never cross runtime messaging (the Firefox background factory composes it via `createBackgroundEngineHost`), transferable file delivery at the worker boundary, an unconditional `error` transition after any fatal worker failure, and adapter destroy releasing its offscreen session lease; unit-tested plus a real-engine load→translate integration test (see `docs/bergamot.md` §15.7). The internal `engine.loadModel`/`engine.unloadModel`/`engine.translate`/`engine.cancelTranslation` requests are typed and validated but handled only by the offscreen bridge, not the background router. The worker still accepts exactly one model id per request; pivot execution is composed by the TranslationService from two such calls, holding both models loaded under one lease. An EngineHost pool is implemented in `src/engine/host/engine-host-pool.ts` (17 unit tests) and composed in `src/entrypoints/offscreen.ts`: up to two EngineHost instances behind the same `EngineHost` interface, whole-request dispatch to the least busy live instance, lazy growth with model replay, idle release of the extra instance after 60 s, broadcast load/unload/cancel and an aggregated status (`docs/bergamot.md` §15.8); measured against the pinned engine in headless Chromium, including a run through the shipped pool. Not implemented: `translateViaPivoting` as a production path (rejected by the issue #60 spike because it hides the intermediate text), the idle unload timer, engine.status.changed subscription in the background router, and the pool on Firefox (the in-process adapter keeps a single host — the pool was measured in Chromium only). |
| Page translation | Documented | Discovery, segmentation, renderer/restoration (issues #50, #51), and the page translation controller are implemented in `src/content/page-translation/` (issue #52): the controller composes the pipeline (state machine with acceptance-epoch and document-generation invalidation, subscription scheduler with one segment per request, per-subscriber fan-out and two operations in flight, mutation handler with owned-operation attribution, input-keyed output cache, BCP 47 segment-language compatibility) and is wired to the content runtime (`src/entrypoints/content-runtime.ts`) with the content-side `translation.restore` handler and a MAIN-world SPA history hook (`src/entrypoints/spa-hook.ts`); the `translation.start` contract carries the explicit `text`/`html` format discriminator (sender-authoritative payload, no tab/frame/route fields), `translation.*` handlers are registered behind the background router with split sender policies (start/cancel content scripts, restore internal contexts) plus the tab-addressed restore forwarder; the content-background path is covered end-to-end through the memory bus with the production policy. The MAIN-world SPA history hook and the engine `html: true` path were additionally verified in the packed extensions (2026-11-09): Chrome (headless, CDP) 14/14 checks — markers preserved through html translation, hook semantics, MAIN→ISOLATED event delivery with URL reading — and Firefox (temporary add-on, geckodriver) 8/8 — hook semantics and the anchor-marker html translation with the real WASM runtime. Not implemented: automatic content-based language detection (`detecting` state reserved; automatic proposals use declared `documentElement.lang` only), IntersectionObserver prioritization (queue priority field present, all segments `document`), and `translation.progress` publishing. The current trigger is the popup card; the 2026-11-16 live Chrome smoke covered the earlier banner. Apply-stage rejections on real sites were fixed on 2026-11-20: the segmenter enforces a one-marker budget per structured segment (re-splitting over-budget runs at sentence and depth-0 boundaries; bergamot.md §6.5, technical-risks.md R-24), the renderer keeps whitespace-trimmed inline text and excluded/contentless children of segment parents verbatim instead of rejecting them, and an engine output that empties a marker with meaningful source text is rejected fail-closed. A live sweep across GitHub, github.blog/changelog, MDN and Wikipedia measured apply failures 15→4, 135→0, 29→2 and 33→67 (Wikipedia's residue is fail-closed citation superscripts) with applied segments up by 64/137/38/196 respectively. |
| Translation model management | Documented | Model catalog and resolver implemented in `src/models/` (issue #44): bundled catalog auto-generated from Mozilla Remote Settings (`src/models/catalog.json` — every model compatible with the pinned runtime's executed capability profiles; no fixed language, architecture, or version lists), runtime-validated schema with digest/revision verification, language normalization, direct+pivot route resolution with revision-aware installed filtering (`docs/models.md` §2.5, §4.4–4.5). Model storage implemented in `src/background/models/persistence/` and `src/background/storage/` (issue #45): IndexedDB database `glyphlet-models` (`src/background/storage/model-database.ts`) with content-addressed model files, installation records (per-file download-source provenance since issue #46), staging chunks, and the OperationRepository from `docs/protocol.md` §11 (`src/background/operations/`); staging-and-commit with size/SHA-256 verification, status-guarded staging mutations including per-file staging reset, shared-file reference counting, deletion, orphan cleanup, quota-error mapping, and incremental SHA-256 hashing in `src/models/sha256.ts`. ModelManager implemented in `src/background/models/` (issue #46): `model-manager.ts` orchestrating dedup by `modelId`, per-model locks between download and deletion, pre-flight disk estimate, the documented operation lifecycle with events persisted before emission, cancellation via `AbortController`, deletion through the storage layer, and §11.3 recovery as interrupted on lazy initialization; `download/download-manager.ts` streaming catalog sources over HTTPS with `redirect: 'error'`, wire and decoded size/SHA-256 verification, no fallback after a verification failure, and zstd decoding through `fzstd` in a dedicated Web Worker (bounded 64 KiB pieces, 4 MiB staging chunks; window-size verified against all catalog attachments above 32 MiB). On Chrome the decode worker is hosted in the Offscreen Document and reached through the internal `zstd.push`/`zstd.close` relay (`docs/protocol.md` §6.4, base64 chunks because runtime messaging JSON-serializes payloads); on Firefox the worker runs directly in the background event page. `model.*` handlers registered in the background entrypoint with `MessageRouter.publish` for progress events. Manual smokes passed for both browsers: Chrome 21/21 checks against a local mock of the attachment CDN (offscreen decode, installation, cancellation, restart recovery, source failure, ~50 MB peak offscreen heap) and Firefox 16/16 against the live Mozilla CDN. The official attachment CDN serves model files only to Firefox clients — a Chrome User-Agent receives `406` (`docs/technical-risks.md` R-17). Chrome rewrites the `User-Agent` for that single domain through a scoped declarativeNetRequest static rule, verified end-to-end against the live CDN with byte-exact digests; Firefox downloads use the official source directly, and a verified Glyphlet mirror remains the documented fallback if Mozilla blocks the rewrite. Issue #47 additions: shared `ModelUsageCoordinator` (`model-usage-coordinator.ts`) with atomic all-or-nothing leases and idempotent release; `deleteModel` marks deleting, drains leases and unloads through a composed EngineHost hook inside the per-model lock (`docs/models.md` §10.1); `persistence/model-file-reader.ts` reads installed model bytes inside the engine context with pre-conversion size caps and corrupted-installation marking. Pivot routes are executable: the catalog lists them, the service loads both models, and pair deletion protects shared models unless the user confirms the forced mode. Not implemented: remote catalog refresh, a configured Glyphlet mirror. |
| Terminology overlay | Documented (`docs/dictionaries.md`) | Implemented (2026-11-26): engine-independent correction layer in `src/overlay/` — locale-tag-agnostic core (normalization with a UTF-16 offset map, longest-match matcher with the documented conflict order, selector, SHA-256 fingerprint) plus the `SpanMapper` contract with the active `sentence-spans` mapper, the range applier, and the built-in registry (pilot `en→ru` set "Glyphlet Surfing", own-authored content), which keeps each shipped set as a named unit with its own switch rather than dissolving it into rows. Background side in `src/background/dictionaries/`: separate `glyphlet-dictionaries` IndexedDB database (schema version 2, `dictionaryRules` keyed by pair + normalized source, `dictionaryMeta` revision, `dictionarySetStates` per-set switch where no row means the shipped default — added by a guarded migration so an install whose database predates the switch gains the store instead of failing every write), manager composing validated frozen built-ins over user rows and filtering switched-off sets out of the snapshot, `dictionary.state` / `dictionary.rule.list|save|delete` / `dictionary.set.toggle` handlers with sender policy. Applied inside `translation-service.ts` as a pre-engine fast path on an exact whole-segment rule and, for `format: 'text'`, as a post-translation rewrite of sentences covered unambiguously 1:1; the fingerprint keys the page output cache, the scheduler dedup key, and the popup result cache, so a rule edit or a dictionary switch invalidates both. Failures degrade to the untouched engine output (`docs/technical-risks.md` R-33). Pivot routes are covered per leg (leg-1 rules see the source and rewrite the intermediate, leg-2 rules see the rewritten intermediate) and an overall-pair rule applies only through a proven one-to-one span composition. Not implemented: substitution inside a partially matching sentence (R-34), `format: 'html'` coverage, import/export, user-defined dictionary containers |
| Security mechanisms | Documented | To be verified |
| Popup and settings UI | Documented | Popup text translation and settings sections implemented; a full-surface current-page screen replaces the page banner, with inline progress, an explicit Hide action, a compact launcher, per-document screen persistence and a per-site automatic-translation switch. No selected-text UI or dictionary import/export. |
| Chrome support | Requirements documented | To be verified |
| Firefox support | Requirements documented | To be verified |
| Automated tests | Requirements documented | Vitest configured; unit tests cover the shared messaging contracts, the transport layer, the background runtime, the content script runtime, the Bergamot worker (protocol validation, runtime states, model registry ownership, queue semantics), the EngineHost lifecycle with its browser adapters (state machine, single-flight and barriers, failure table, offscreen discovery and recovery, handler registration), and the model catalog (schema and digest validation, language normalization, route resolution, catalog generator fixtures), plus the model storage repositories (operation transitions, staging and commit guards, shared-file reference counting, quota rollback, reopen persistence) and the ModelManager layer (zstd decode handler against a committed `.zst` fixture, offscreen decode relay with base64 chunk transport and decoder reaping, download pipeline with injected fetch/decoder, operation lifecycle with persist-before-emit ordering, cancellation, deletion, per-model locking, recovery matrix, handler routing, usage-coordinated deletion with lease draining) against fake-indexeddb. Issue #47 test coverage additionally includes: EngineHost model/translate operations with revision-aware reload and crash-with-pending recovery (real-engine host load→translate integration), the model usage coordinator (atomicity, idempotent release, drain), the model file reader (caps before conversion, corrupted marking), the byte-free internal engine messaging contracts (JSON round-trip), the offscreen adapter retry-vs-no-retry semantics for the new operations, the TranslationService (route selection, cancellation lifecycle, delivery-race re-issue, delete coordination), and the translation handler registration module. Issue #52 additions: the controller/scheduler/mutation-handler/output-cache/language-compatibility units, the content-side restore handler mapping, the tab-addressed restore forwarder, the split sender-policy matrix with a content-script-shaped sender, and a content-background end-to-end suite (memory bus + real wiring + production sender policy + scripted engine adapter: per-format `options.html`, restore through the forwarder, epoch invalidation of late results, SPA re-scan, internal-sender denial); the engine integration tests now cover the HTML edge cases required by `bergamot.md` §6.5. Issue #60 additions: route-candidate invariants and planner candidates; pivot execution order, one lease across both models, partial-load release, cancellation during preload/between legs/second leg, aggregate load-failure determinism, exactly-one-result validation and HTML structure after each leg; per-leg and overall dictionary overlay composition; consumer-aware download cancellation (the popup and the page each register a consumer); pivot preflight selection and all-candidate download status; and a real-engine `uk-en` + `en-es` integration test for leg text order, the overall 1:1 rule, HTML markers, cancellation and RSS measurements (`docs/benchmarks/pivot-segments.json`). Issue #48 additions: the background service composition was extracted from the entrypoint into `createBackgroundServices` (`src/background/background-wiring.ts` — catalog validated before any service is created so the router failure path cannot leak an engine adapter, registration rollback, per-start service generations with manager-first teardown) with composition tests over the real router, EngineHost, in-process adapter, ModelManager and fake-indexeddb, including §11.3 operation recovery through a real controller restart cycle; and an EngineHost integration test feeds corrupted model resources to the real pinned runtime, which reports them through a native abort — asserting the fatal-path rejection (`ENGINE_NOT_READY`), the unconditional error transition with no phantom registration, and fresh-worker recovery (see `docs/bergamot.md` §14.1). Runtime integration tests run the pinned real engine with the en→es and uk→en test models (both bundled architectures) when artifacts are fetched, including an EngineHost init→dispose→re-init cycle and bundled-catalog-to-artifact verification. The terminology overlay adds core unit tests (normalization and offset mapping, matcher conflict order, selector, fingerprint stability, registry pair-agnosticism over a synthetic `de→ru` manifest), a mapper conformance suite any `SpanMapper` must pass, applier tests over UTF-8 byte ranges incl. surrogate pairs and gaps, storage tests on fake-indexeddb (atomic revision bump, rollback when the meta write fails, constraint collision, built-in restored after delete, per-set switch persistence with a switch that bumps nothing and an unreadable state store falling back to the shipped default), manager tests over a real database (set listing per pair, a switched-off set dropped from the snapshot and from the override badge, and a built-in rule id still recognised as read-only while its set is off), handler tests for `dictionary.set.toggle` (answer shape, revision continuity, unknown set refused with user-readable wording, storage failure passed through), a sender-policy coverage test asserting every `REQUEST_TYPES` entry has a policy, and `src/overlay/bergamot.integration.test.ts`, which runs the pinned real engine with the bundled `en→ru` model to prove the fast path issues no engine call, that a whole-sentence rule rewrites one sentence and leaves the rest byte-identical, that an empty or foreign-pair snapshot changes nothing, and that a mid-sentence term is reported as unmatched rather than substituted. The interface side is covered by testing-library suites of its own: the `Switch` primitive (accessible position, pointer and keyboard change, a busy switch that refuses input) and the Dictionary section (one row and one switch per built-in dictionary with its words never listed, the switch painted from the background answer and left untouched when the write fails, the single-write guard across rows and switches, an override badge that follows which dictionaries are on, and the saved-phrase add/edit/turn-off/remove flows). The test suite runs in CI alongside lint, typecheck, and the Chrome/Firefox MV3 builds; the runtime integration job additionally runs on pull requests with fetched artifacts. |

Always inspect the repository before moving components from planned or documented status to implemented status.

## 6. Known Technical Constraints

The following constraints must be preserved during development:

- Do not use `innerHTML` for page translation.
- Do not distribute translated text across source DOM nodes using heuristic matching.
- Preserve original content so it can be restored.
- Reject stale asynchronous translation results using the documented validation mechanisms.
- Treat translation HTML as untrusted input and apply strict sanitization.
- Keep browser-specific behavior isolated where practical.
- Do not automatically download models merely because a user selects a language.
- Use staging-and-commit for model updates.
- Do not assume that model downloads can be resumed.
- Preserve applicable third-party license notices and source-code obligations.

Refer to the relevant documentation for full requirements and edge cases.

## 7. Open Decisions and Unresolved Questions

Some product and technical details remain subject to validation or further agreement.

In particular:

- The activation mechanism for selected-text translation.
- Whether page-level translation controls are necessary for the MVP.
- Whether automatic translation of newly opened pages should be supported.
- Browser-specific runtime and lifecycle edge cases.
- Practical performance and memory characteristics of the selected models.

Before implementing any unresolved behavior, check the relevant documentation and existing code. Do not silently turn an open question into an architectural decision.

## 8. Development Priorities

Use the following priorities as a general direction, not as a substitute for checking the current task backlog.

1. Verify the existing repository structure and implementation status.
2. Complete the MVP translation pipeline.
3. Integrate and validate Bergamot in the target browser environments.
4. Implement reliable model loading and lifecycle management.
5. Implement page translation, structured rendering, and restoration for the single Translated mode.
6. Complete the popup and essential settings.
7. Validate security, browser compatibility, and translation correctness.
8. Add automated tests for critical functionality.

Priorities may change as implementation reveals technical constraints.

## 9. Documentation Maintenance

This file is a high-level snapshot, not a replacement for technical documentation.

- Keep it concise and focused on the current project state.
- Update it after significant implementation milestones.
- Distinguish implemented, in-progress, planned, and blocked functionality.
- Do not duplicate detailed architectural explanations from `docs/`.
- Do not record temporary debugging notes or individual task logs here.
- Verify claims against the source code before updating implementation status.
- Keep unresolved decisions explicit until they are formally resolved.
- Update the last-updated date whenever the file is revised.

## 10. Instructions for AI Agents

Before starting work:

1. Read the root `AGENTS.md`.
2. Read this file to understand the current project context.
3. Inspect the relevant source code and existing implementation.
4. Read the applicable documents in `docs/`.
5. Check for conflicts between the implementation, documentation, and stated project decisions.

Never treat this file as proof that a feature exists in the code.

When completing a task, report relevant changes to the project state and indicate whether this file or any technical documentation requires an update.
