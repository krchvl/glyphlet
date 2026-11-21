# Project State

> Last updated: 2026-11-21 (Page translation progress moved to a status pill rendered below the full page banner; the phase button and status line are hidden while the pill carries the message; the translated and translation-partial banner states show actions only — no status line; confirmation pills for Never translate / site snooze; "Original page restored." status; no separate bottom notification stack by product decision)
> Status: Based on established project context. Implementation status must be verified against the current repository.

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
- Translation requests are processed sequentially by a single Bergamot Worker in the MVP.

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

The popup shows the bilingual shell (issue #53, restored 2026-11-13): the header with the brand mark and settings action, the language bar with searchable selectors and a swap control, and two content cards — an editable source card and the translated card, each with a copy action. It is built on the design-token layer in `src/shared/styles/`, the logic-free component layer in `src/shared/ui/`, and the widgets in `src/widgets/`, composed in `src/entrypoints/popup/`. Direct text translation is implemented: typing translates after a 400 ms debounce through `translation.text.start`/`cancel`, the source is explicit (no Auto-detect for typed text), both languages persist in `storage.local`, superseded requests are cancelled, missing models download on demand with progress status and a Retry action, the source text is capped at 5000 UTF-16 code units, and the typed text with its last successful translation persists locally across popup sessions. The popup uses the fixed regional composition recorded in `docs/ui/mockup-spec.md` §2.0/§6 (dark header and language bar over a light content area); theme switching is deferred (technical-risks.md Q-12). The header menu button toggles an in-popup menu panel that pushes in from the right beneath the persistent header while the translation view shifts left and dims; the header button morphs between the menu and back icons in place. Every menu row (2026-11-18) navigates to its own section view: sections push in with the same recipe while the menu itself shifts left, dims, and becomes inert; Escape closes exactly one layer at a time; the header button gains a back-arrow state returning from a section to the menu. Settings offers the theme preference (System/Light/Dark through `data-theme` token remapping, persisted, with System following `prefers-color-scheme`; a change is covered by the splash with a progress bar while the swap runs underneath) and the default target language (persisted; the page banner uses it after the last explicitly selected target and before the browser-UI fallback). The page banner follows the same theme preference (2026-11-19): the banner theme controller applies the resolved theme on the shadow wrapper, System follows `prefers-color-scheme` live, and storage changes apply while the banner is visible. The banner keeps its full card while translation work runs; the phase button and status line are replaced by a status pill rendered below the card (spinner + phase status), keeping Cancel (preparation/translation) and Close; the translated and translation-partial states show actions only, without a status line (2026-11-21); after the banner hides, confirmation pills report `Never translate <language>.` and `Hidden for this site.` without undo, and a successful restore reports `Original page restored.` on the banner status line (`docs/content.md` §6.1, `docs/ui/design-system.md` §6.8). Models lists installed/loaded/downloading pairs with size and date and performs pair-level background operations (`model.deletePair` keeps models other pairs still reference, `model.cancelPairDownload`) with two-step delete confirmation, retry on partial failure, and no model names, WASM details, or numeric progress. The pickers and the Models section show three lifecycle states (2026-11-19): Loaded (green; the pair's route models are resident in engine memory, exposed through `catalog.pairStatuses` from the EngineHost status), Installed (yellow; files on disk), Available (grey; not installed or unknown), with Downloading… kept as a transient state; the popup refreshes the statuses after a text translation settles. Privacy explains local processing and clears the banner suppression preferences and the typed text (storage plus live state, debounced-save race guarded); Dictionary is an empty state, Advanced a placeholder, About and Help carry static info and project links (`docs/ui/mockup-spec.md` §5).

The page-translation workflow is implemented end-to-end in the background and content layers: language options come from the executable catalog pairs (`catalog.languages`), and the page-level requests drive the addressed tab. Since 2026-11-16 the "Translate?" page banner is the product trigger: the manifest declares `http://*/*` + `https://*/*` access as required host permissions (granted at install in Chrome; ad hoc through the browser's extension UI in Firefox), the background injects the page runtime on completed http/https navigations and synchronizes already-open completed tabs at start, and the banner appears when the declared page language resolves to a supported source (target defaults to the browser UI language when a direct pair exists, otherwise to a supported fallback — for example a Chinese page under a Russian browser UI offers English). It starts translation, downloads missing models with the existing ModelManager, shows progress without percentages, keeps Restore original after success, and persists Never translate / Don't show for site preferences. Document sessions, permission revocation teardown, BFCache re-registration and the structured sender policy are implemented and tested; Firefox may leave the grant ungranted until the user acts, so injection stays off there (technical-risks.md R-22). The `usePageTranslation` hook remains in the popup layer as historical coverage but the popup itself now translates typed text.


### Page Translation Rendering

Page translation has one user-facing mode: **Translated**. Eligible logical blocks are replaced in place; supported inline markup and links are handled through constrained Bergamot HTML processing and identity-preserving DOM reconstruction. Block-level content inside an inline wrapper, such as a whole-card link (`<a><div><p>…</p></div></a>`), becomes its own run container: the wrapper's inline serialization is dropped, and the wrapper node stays untouched in the DOM, so linked card headings are translated without cloned anchors.

Segments whose output cannot be mapped unambiguously to their original elements remain unchanged. There is no Bilingual mode or adjacent-translation fallback.

Scheduling backpressure is lossless (2026-11-16): the scheduler queue keeps its limits (segment count, queued characters, subscribers per merged operation) but never drops on overflow — the controller holds overflowing segments in a pending pool and re-offers them as operations settle, re-validating each against the registry; cancellation (stop, restore, navigation) clears the pool before cancelling the scheduler. Runs crossing non-serializable inline elements (`cite`, `var`, custom inline) and inline subtrees abandoned at block boundaries are structurally conflicted at discovery, counted in `counts.skipped`, and reported through the partial-translation status; rescans skip containers whose region intersects renderer-owned content, so rebuilt DOM is never re-segmented (technical-risks.md R-23).

The full page translation flow (discovery → scheduling → translation requests → rendering → restoration) is wired through the PageTranslationController (issue #52, `src/content/page-translation/controller/`, content.md §9). The "Translate?" page banner is the user-facing trigger (2026-11-16): it forwards start/prepare/download/cancel/restore commands through the background, reads the controller snapshot, and keeps Restore original after success. The content-background path is covered end-to-end in vitest through the memory bus with the production sender policy, including the banner-driven page requests. A live Chrome MV3 smoke (2026-11-16, real catalog, engine and model download from the Mozilla CDN) passed the full scenario on an English local page with a Russian browser UI: automatic banner (English → Russian) → model download → translated DOM (`Здравствуй, мир.`) → Restore original; it also verified persistent Never translate and site snooze, and the structured unavailable result on `chrome://extensions`. The smoke build relied on full host permissions, which the manifest now declares at install. The equivalent Firefox MV3 live smoke has not been run yet.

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
| Messaging protocol | Documented | Shared contracts implemented in `src/shared/messaging/` (typed envelopes, `RequestMap`/`EventMap`, errors, runtime validation including response payloads, protocol versioning; unit-tested). Transport layer implemented in `src/shared/transport/` (channel abstraction, Chrome/Firefox messaging adapters with delivery-failure classification, runtime + test channels, correlation, timeouts, cancellation, cleanup, delivery recovery with a bounded retry policy restricted to retry-safe request types; unit-tested, see `docs/transport.md`). Background runtime implemented in `src/background/` (BackgroundController lifecycle with idempotent start and async destroy with an `onDestroy` hook, MessageRouter owning the background transport, handler registration, and event publishing; engine and model handlers registered through the extension point; unit-tested, see `docs/background.md`). TranslationService implemented in `src/background/translation/` (issue #47): route resolution on the background (identity short-circuit, strict supplied-route matching, pivot-only → `UNSUPPORTED_ROUTE`, missing models → `MODEL_NOT_FOUND` without implicit downloads), usage leases held across the whole translation, engine initialization and per-model loading, single-segment worker translation correlated by the envelope requestId, registry-authoritative cancellation with a bounded recent-cancellation memory and re-applied racing cancels; the handler registration module is implemented and tested but deliberately not wired behind the router — sender authorization exists (issue #57), and the remaining blocker is the product decision on which contexts may start a translation (background.md §3) — so the user-facing translation flow is not reachable yet. Content script runtime implemented in `src/content/` (ContentController owning the content transport, typed requests to Background, incoming handler registration, event subscription, automatic delivery recovery after background unavailability, idempotent start; unit-tested, see `docs/content.md`). Page translation discovery and segmentation implemented in `src/content/page-translation/` (issue #50): element policy tables, TreeWalker discovery into flat token runs with language-state splitting and structural-conflict flags, whitespace-normalizing serializer with explicit `text`/`html` payloads and opaque reference markers, oversized splitting at sentence boundaries, and an immutable generation-based segment registry; standalone modules not wired to the content entrypoint yet — browser-level visibility and language behavior still requires live-Chrome/Firefox verification at integration (see `docs/content.md` §7). The renderer and restoration are implemented in `src/content/page-translation/renderer/` (issue #51): DOMPurify 3.4.17 sanitizer with the validated `security.md` §4.2 configuration, structural validation of sanitized output (markers, tag parity, nesting), plain-text application through per-node span records in original-value coordinates (multi-node segments require adjacent ranges), identity-preserving structured rebuild via a build/commit split with journaled rollback and canonical per-parent range records, and conflict-aware restoration with terminal conflict decisions and per-parent partial restoration; the renderer checks DOM-level freshness only — registry-generation verification before `apply()` is the future controller's contract — and marker preservation through the pinned engine's HTML mode is verified by an en-es integration test. EngineHost context lifecycle management implemented (compatibility.md §4.3; see `docs/bergamot.md` §15); the offscreen bridge accepts only extension-internal senders via a channel-level guard. Operation recovery orchestration implemented inside the ModelManager (`docs/protocol.md` §11.3). Handlers receive a request context with the envelope `requestId` and the normalized browser-provided sender (`docs/transport.md` §3), and send options can carry an explicit requestId for cross-request correlation. Sender authorization is enforced by a fail-closed per-request-type sender policy at the transport boundary (`src/background/sender-policy.ts`): `engine.initialize`/`engine.dispose`/`engine.status` and `model.download`/`model.cancelDownload`/`model.delete` accept only extension-internal senders, `model.check`/`model.operation.status` stay open to content scripts, and the background router cannot be created without a policy. The TranslationService handlers are registered behind the router (issue #52): `translation.start`/`translation.cancel` accept content script senders only (`isContentScriptSender`), `translation.restore` accepts extension-internal senders and is forwarded to the addressed tab/frame with the content verdict relayed unchanged. Background→Content delivery is implemented as tab/frame addressing in `src/shared/transport/tab-routing.ts` (issue #49): `createTabTransport` composes the transport core over an explicit-`frameId` `tabs.sendMessage` channel (send-only `OutboundTransport`, target/payload consistency checks, delivery-failure classification shared with the runtime adapters in `channels/delivery-failures.ts` — a confirmed missing tab is non-retryable `unknown`, a missing receiver on an existing tab stays retryable `context-unavailable`); content scripts receive targeted requests and events through the existing runtime channel. Remaining: document-level addressing (`documentId`), content script injection into frames, and `translation.progress` publishing (no consumer yet). |
| Bergamot integration | Documented | Worker implemented in `src/engine/` (message protocol, engine runtime, model registry, sequential translation queue, worker entrypoint; unit-tested, runtime integration test with the pinned real engine, dev-only smoke page). EngineHost implemented in `src/engine/host/` (state machine, single-flight init with dispose barriers, worker monitoring and fresh-worker recovery, worker-command timeouts) with browser adapters in `src/background/engine/` (Chrome Offscreen Document hosting with lazy creation, discovery and delivery-failure recovery; Firefox in-process hosting) and an offscreen entrypoint bridging `engine.*` over the transport; unit-tested plus a real-engine integration test (see `docs/bergamot.md` §15). Chrome offscreen and Firefox event-page paths verified manually in the packed extensions (2026-11-01, `bergamot.md` §14.1). Engine is pinned to Bergamot Translator v0.6.0 with a verified glue/WASM pair (see `docs/bergamot.md` §14). EngineHost model operations implemented (issue #47): `loadModel`/`unloadModel`/`translate`/`cancelTranslation` with revision-aware loaded-model tracking (truthful `loadedModelIds`), late-response reconciliation after a timed-out load, self-healing unload/load so host and worker registries cannot desync into leaks or blocked revision updates, and single-flight per-model loading with a re-check under the lock so concurrent loads reuse the completed one instead of unloading a model from under an active translation, an injected engine-context model file reader so model bytes never cross runtime messaging (the Firefox background factory composes it via `createBackgroundEngineHost`), transferable file delivery at the worker boundary, an unconditional `error` transition after any fatal worker failure, and adapter destroy releasing its offscreen session lease; unit-tested plus a real-engine load→translate integration test (see `docs/bergamot.md` §15.7). The internal `engine.loadModel`/`engine.unloadModel`/`engine.translate`/`engine.cancelTranslation` requests are typed and validated but handled only by the offscreen bridge, not the background router. Not implemented: pivot execution in the worker, the idle unload timer, engine.status.changed subscription in the background router. |
| Page translation | Documented | Discovery, segmentation, renderer/restoration (issues #50, #51), and the page translation controller are implemented in `src/content/page-translation/` (issue #52): the controller composes the pipeline (state machine with acceptance-epoch and document-generation invalidation, subscription scheduler with one segment per request and per-subscriber fan-out, mutation handler with owned-operation attribution, input-keyed output cache, BCP 47 segment-language compatibility) and is wired to the content runtime (`src/entrypoints/content-runtime.ts`) with the content-side `translation.restore` handler and a MAIN-world SPA history hook (`src/entrypoints/spa-hook.ts`); the `translation.start` contract carries the explicit `text`/`html` format discriminator (sender-authoritative payload, no tab/frame/route fields), `translation.*` handlers are registered behind the background router with split sender policies (start/cancel content scripts, restore internal contexts) plus the tab-addressed restore forwarder; the content-background path is covered end-to-end through the memory bus with the production policy. The MAIN-world SPA history hook and the engine `html: true` path were additionally verified in the packed extensions (2026-11-09): Chrome (headless, CDP) 14/14 checks — markers preserved through html translation, hook semantics, MAIN→ISOLATED event delivery with URL reading — and Firefox (temporary add-on, geckodriver) 8/8 — hook semantics and the anchor-marker html translation with the real WASM runtime. Not implemented: automatic content-based language detection (`detecting` state reserved; banner auto-show uses declared `documentElement.lang` only), IntersectionObserver prioritization (queue priority field present, all segments `document`), and `translation.progress` publishing. The user-facing trigger is now the page banner (2026-11-16) and the live Chrome translation smoke passed. Apply-stage rejections on real sites were fixed on 2026-11-20: the segmenter enforces a one-marker budget per structured segment (re-splitting over-budget runs at sentence and depth-0 boundaries; bergamot.md §6.5, technical-risks.md R-24), the renderer keeps whitespace-trimmed inline text and excluded/contentless children of segment parents verbatim instead of rejecting them, and an engine output that empties a marker with meaningful source text is rejected fail-closed. A live sweep across GitHub, github.blog/changelog, MDN and Wikipedia measured apply failures 15→4, 135→0, 29→2 and 33→67 (Wikipedia's residue is fail-closed citation superscripts) with applied segments up by 64/137/38/196 respectively. |
| Translation model management | Documented | Model catalog and resolver implemented in `src/models/` (issue #44): bundled catalog auto-generated from Mozilla Remote Settings (`src/models/catalog.json` — every model compatible with the pinned runtime's executed capability profiles; no fixed language, architecture, or version lists), runtime-validated schema with digest/revision verification, language normalization, direct+pivot route resolution with revision-aware installed filtering (`docs/models.md` §2.5, §4.4–4.5). Model storage implemented in `src/background/models/persistence/` and `src/background/storage/` (issue #45): IndexedDB database `glyphlet-models` (`src/background/storage/model-database.ts`) with content-addressed model files, installation records (per-file download-source provenance since issue #46), staging chunks, and the OperationRepository from `docs/protocol.md` §11 (`src/background/operations/`); staging-and-commit with size/SHA-256 verification, status-guarded staging mutations including per-file staging reset, shared-file reference counting, deletion, orphan cleanup, quota-error mapping, and incremental SHA-256 hashing in `src/models/sha256.ts`. ModelManager implemented in `src/background/models/` (issue #46): `model-manager.ts` orchestrating dedup by `modelId`, per-model locks between download and deletion, pre-flight disk estimate, the documented operation lifecycle with events persisted before emission, cancellation via `AbortController`, deletion through the storage layer, and §11.3 recovery as interrupted on lazy initialization; `download/download-manager.ts` streaming catalog sources over HTTPS with `redirect: 'error'`, wire and decoded size/SHA-256 verification, no fallback after a verification failure, and zstd decoding through `fzstd` in a dedicated Web Worker (bounded 64 KiB pieces, 4 MiB staging chunks; window-size verified against all catalog attachments above 32 MiB). On Chrome the decode worker is hosted in the Offscreen Document and reached through the internal `zstd.push`/`zstd.close` relay (`docs/protocol.md` §6.4, base64 chunks because runtime messaging JSON-serializes payloads); on Firefox the worker runs directly in the background event page. `model.*` handlers registered in the background entrypoint with `MessageRouter.publish` for progress events. Manual smokes passed for both browsers: Chrome 21/21 checks against a local mock of the attachment CDN (offscreen decode, installation, cancellation, restart recovery, source failure, ~50 MB peak offscreen heap) and Firefox 16/16 against the live Mozilla CDN. The official attachment CDN serves model files only to Firefox clients — a Chrome User-Agent receives `406` (`docs/technical-risks.md` R-17). Chrome rewrites the `User-Agent` for that single domain through a scoped declarativeNetRequest static rule, verified end-to-end against the live CDN with byte-exact digests; Firefox downloads use the official source directly, and a verified Glyphlet mirror remains the documented fallback if Mozilla blocks the rewrite. Issue #47 additions: shared `ModelUsageCoordinator` (`model-usage-coordinator.ts`) with atomic all-or-nothing leases and idempotent release; `deleteModel` marks deleting, drains leases and unloads through a composed EngineHost hook inside the per-model lock (`docs/models.md` §10.1); `persistence/model-file-reader.ts` reads installed model bytes inside the engine context with pre-conversion size caps and corrupted-installation marking. Not implemented: pivot execution in the worker, remote catalog refresh, a configured Glyphlet mirror. |
| Security mechanisms | Documented | To be verified |
| Popup and settings UI | Documented | Popup implemented (issue #53): design tokens in `src/shared/styles/`, logic-free component layer in `src/shared/ui/` (Button, IconButton, Card, BrandMark, searchable picker on Headless UI primitives) with vitest + testing-library coverage, widgets in `src/widgets/` composed in `src/entrypoints/popup/`; the visible shell is the bilingual layout restored on 2026-11-13 (language pair from executable catalog pairs, editable source card + translated card with copy actions, both languages persisted). Direct text translation is implemented (issue #53 follow-up): 400 ms debounce over `translation.text.start`/`cancel`, explicit source, superseded-request cancellation, model download wait with `operationId` tracking and Retry, 5000 UTF-16 unit limit, and privacy-preserving error mapping. The page-translation backend (catalog.languages, translation.page.*, sender-tab targeting, document sessions, on-demand injection, model downloads) is implemented and covered by unit, policy-matrix and memory-bus e2e tests. The product "Translate?" page banner is implemented: automatic display with install-time page access, real language pair resolution (target priority: last explicitly selected → stored default target preference → browser UI language), translation/download/cancel/retry/restore states, and persistent suppression preferences. The popup settings sections are implemented (2026-11-18): Settings (theme with `data-theme` dark remap + default target language), Models (pair-level `model.deletePair`/`model.cancelPairDownload` background operations with shared-model protection — view plus delete/cancel, not a full model-storage manager), Privacy (clearing Never translate/snooze and typed text), Dictionary empty state, Advanced placeholder, About/Help info. Live Chrome MV3 smoke (2026-11-18) passed the section flows, Escape layering, privacy clears and the theme switching incl. the dark remap and System via an emulated color-scheme change; Q-12 is closed. The page banner reads the same preference into its shadow wrapper (banner-theme controller, 2026-11-19; unit-tested, no live dark-banner smoke yet). Not implemented: dictionary management backend, selected-text translation UI |
| Chrome support | Requirements documented | To be verified |
| Firefox support | Requirements documented | To be verified |
| Automated tests | Requirements documented | Vitest configured; unit tests cover the shared messaging contracts, the transport layer, the background runtime, the content script runtime, the Bergamot worker (protocol validation, runtime states, model registry ownership, queue semantics), the EngineHost lifecycle with its browser adapters (state machine, single-flight and barriers, failure table, offscreen discovery and recovery, handler registration), and the model catalog (schema and digest validation, language normalization, route resolution, catalog generator fixtures), plus the model storage repositories (operation transitions, staging and commit guards, shared-file reference counting, quota rollback, reopen persistence) and the ModelManager layer (zstd decode handler against a committed `.zst` fixture, offscreen decode relay with base64 chunk transport and decoder reaping, download pipeline with injected fetch/decoder, operation lifecycle with persist-before-emit ordering, cancellation, deletion, per-model locking, recovery matrix, handler routing, usage-coordinated deletion with lease draining) against fake-indexeddb. Issue #47 test coverage additionally includes: EngineHost model/translate operations with revision-aware reload and crash-with-pending recovery (real-engine host load→translate integration), the model usage coordinator (atomicity, idempotent release, drain), the model file reader (caps before conversion, corrupted marking), the byte-free internal engine messaging contracts (JSON round-trip), the offscreen adapter retry-vs-no-retry semantics for the new operations, the TranslationService (route selection, cancellation lifecycle, delivery-race re-issue, delete coordination), and the translation handler registration module. Issue #52 additions: the controller/scheduler/mutation-handler/output-cache/language-compatibility units, the content-side restore handler mapping, the tab-addressed restore forwarder, the split sender-policy matrix with a content-script-shaped sender, and a content-background end-to-end suite (memory bus + real wiring + production sender policy + scripted engine adapter: per-format `options.html`, restore through the forwarder, epoch invalidation of late results, SPA re-scan, internal-sender denial); the engine integration tests now cover the HTML edge cases required by `bergamot.md` §6.5. Issue #48 additions: the background service composition was extracted from the entrypoint into `createBackgroundServices` (`src/background/background-wiring.ts` — catalog validated before any service is created so the router failure path cannot leak an engine adapter, registration rollback, per-start service generations with manager-first teardown) with composition tests over the real router, EngineHost, in-process adapter, ModelManager and fake-indexeddb, including §11.3 operation recovery through a real controller restart cycle; and an EngineHost integration test feeds corrupted model resources to the real pinned runtime, which reports them through a native abort — asserting the fatal-path rejection (`ENGINE_NOT_READY`), the unconditional error transition with no phantom registration, and fresh-worker recovery (see `docs/bergamot.md` §14.1). Runtime integration tests run the pinned real engine with the en→es and uk→en test models (both bundled architectures) when artifacts are fetched, including an EngineHost init→dispose→re-init cycle and bundled-catalog-to-artifact verification. The test suite runs in CI alongside lint, typecheck, and the Chrome/Firefox MV3 builds; the runtime integration job additionally runs on pull requests with fetched artifacts. |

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
