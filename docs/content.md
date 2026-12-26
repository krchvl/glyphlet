# Content Script Runtime

This document describes the implementation of the content script runtime: the ContentController and its interaction with the transport layer. The component boundaries follow `architecture.md` §2.2 and §3.2.

## 1. Components

| Component | Location | Responsibility |
|---|---|---|
| Transport | `src/shared/transport/` | Message exchange, incoming message validation, handler invocation, error mapping. See `transport.md`. |
| ContentController | `src/content/content-controller.ts` | Owns the content script transport instance, exposes typed requests to Background, incoming handler registration, and event subscription. |
| Content entrypoint | `src/entrypoints/content-runtime.ts` | Starts the controller and nonvisual page coordinator when the background injects the content runtime into a page. |
| Element policy | `src/content/page-translation/element-policy.ts` | Classification tables: inline allowlist (security.md §4.2), excluded elements, transparent metadata elements, block boundaries, marker attribute names, and the `UserExclusionPolicy` seam. |
| Element rules | `src/shared/site-element-rules.ts`, `src/content/element-rules/policy.ts` | Per-origin exclusion rules in `storage.local` (`page:elementRules`) and their compiled per-document policy (page-translation.md §3.4). |
| Element picker | `src/content/element-rules/picker/`, `src/content/element-rules/selector-generator.ts` | Temporary Shadow-DOM picker, rule preview and CSS selector generation. |
| DOM Discovery | `src/content/page-translation/dom-discovery.ts` | TreeWalker traversal producing flat token runs (page-translation.md §2): eligibility, visibility, language states, structural boundaries. |
| Segment serializer | `src/content/page-translation/segment-serializer.ts` | Whitespace normalization, `text`/`html` payload building with reference markers, empty-pair cleanup (page-translation.md §2.3, §5.3). |
| Segmenter | `src/content/page-translation/segmenter.ts` | Composes discovery and serialization into translation-ready `TranslationSegment`s with oversized splitting (page-translation.md §5). |
| Segment registry | `src/content/page-translation/segment-registry.ts` | Content-script-owned segment store with immutable generation-based invalidation (page-translation.md §12.1). |
| Renderer | `src/content/page-translation/renderer/` | Applies translated segments to the DOM and restores them: plain-text span records, sanitized structured rebuild, conflict-aware restoration (page-translation.md §8, §10). |

The ContentController adds ownership and a single registration point. Sending, correlation, validation, dispatching, and error mapping stay at the transport boundary (`transport.md` §5); the controller must not duplicate transport behavior.

## 2. Initialization and Lifecycle

The entrypoint creates the controller and calls `start()` synchronously inside `defineContentScript`. The transport and its channel listener are therefore registered synchronously during content script evaluation, so the context can answer requests as soon as it exists.

The controller lifecycle contract:

- `start()` creates the transport synchronously and is idempotent: calling it while running is a no-op — the transport, its channel listener, and the registrations made through `registerHandlers` are not duplicated.
- `start()` is atomic: if handler registration fails, the created transport is destroyed, partial registrations are dropped, and the error propagates; the controller remains restartable.
- `destroy()` is idempotent and safe to call before `start()`. Pending requests are rejected with `REQUEST_CANCELLED`.
- After `destroy()`, `start()` is allowed again and creates a fresh transport. Registrations do not survive destroy; the restarted context re-registers everything.

Public methods while the controller is not running (before `start()` or after `destroy()`):

- `send()` rejects with a retryable `TRANSPORT_ERROR`.
- `registerHandler()` and `onEvent()` throw.

The content script context lives with the page and holds no state that must survive a restart. The runtime does not destroy the transport on `pagehide` automatically: `pagehide` also fires when a page enters the back-forward cache, and the same JavaScript context resumes afterwards, which would leave a destroyed transport behind on restore. Cleanup is therefore the responsibility of the host code that owns the controller.

## 3. Communication with Background

`send()` performs typed request-response exchange with Background. Payload and response types are inferred from `RequestMap` (`protocol.md` §13); per-type default timeouts follow `protocol.md` §10.

Failures surface as rejected promises with `ProtocolError` (`transport.md` §5):

- An unavailable background context ("Receiving end does not exist") maps to a retryable `TRANSPORT_ERROR`. Firefox may unload and recreate the background context (`compatibility.md` §4.2), so content-side callers must treat this error as recoverable.
- A closed response channel ("The message port closed before a response was received") maps to a retryable `TRANSPORT_ERROR` with `details.failureKind: "response-channel-closed"`. This is the observable symptom of the background context being terminated while a request is in flight.
- An invalidated extension context ("Extension context invalidated") and unclassified (`unknown`) delivery failures map to non-retryable `TRANSPORT_ERROR`s; retrying them automatically is not safe.
- Timeout maps to `REQUEST_TIMEOUT`. A timeout stops only the wait; it does not cancel the remote operation, which requires an explicit cancel request.

### 3.1. Delivery Recovery

The controller owns a delivery recovery layer (`transport.md` §6) and applies it automatically to a restricted set of request types:

- Default retryable types (read-only, retry-safe): `model.check`, `model.operation.status`. Every other type — including `engine.status`, which the background sender policy reserves for extension-internal senders (background.md §3), `model.download`, `model.delete`, and the `translation.*` operations — is sent exactly once.
- Default policy: up to 3 attempts, exponential backoff starting at 250 ms capped at 2000 ms with jitter. These are initial implementation defaults, not guarantees.
- The caller's `timeoutMs` (or the per-type default) is the budget for the whole logical request; each attempt receives the remaining budget. `REQUEST_TIMEOUT` is never retried (`protocol.md` §10.1).
- `destroy()` cancels recovery in progress; affected requests reject with `REQUEST_CANCELLED`.
- The allowlist and the policy can be overridden through `recovery.retryableTypes` and `recovery.policy` in `ContentControllerOptions`. Extending the allowlist is a deliberate decision: a retryable delivery error does not prove that the previous attempt did not execute, so only operations with retry-safe semantics may be retried automatically (`transport.md` §6.1).

## 4. Incoming Requests and Events

Handler registration is the extension point: `createContentController({ registerHandlers })` receives a reference narrowed to `registerHandler` and `onEvent`. The narrowed type prevents initialization code from sending requests or destroying the controller during registration.

Per `protocol.md` §6.1, `translation.restore` is handled by the Content Script: the page translation runtime registers the handler during initialization (content-wiring.ts) and answers with the controller's restoration verdict.

`onEvent()` is implemented at the transport level, but events only reach a content script when they are delivered to its tab and frame: `runtime.sendMessage` broadcasts do not deliver to content scripts (`transport.md` §1), so Background sends requests and events through tab/frame-addressed delivery (`tabs.sendMessage`, `transport.md` §9). Delivery reaches only content scripts that already exist in the addressed frame — `tabs.sendMessage` does not inject scripts, and frame coverage depends on the manifest and host permissions (`compatibility.md` §6.3).

## 5. Security Boundaries

- The content script is less trusted than Background (`security.md` §13); messages it sends are validated at the Background boundary, and responses it receives are validated at the transport boundary.
- Only text and necessary metadata cross the messaging boundary; DOM objects stay inside the content script (`page-translation.md` §5.4).
- The content runtime must not access the Engine Layer, manage models, or initialize WASM (`architecture.md` §14). All translation execution stays behind Background.
- Errors surfaced to content-side callers must not reveal internal paths, secrets, or unnecessary extension state (`security.md` §11).

## 6. Deferred

- Sender metadata propagation and authorization for content-routed operations (`background.md` §3): page translation is coordinated across accessible documents; segment requests are authorized against their registered document session and tab generation.
- Orphaned content script handling: after an extension update or reinjection the old context loses its messaging port but its DOM observers keep running. The current runtime stops through `dispose()` on a real unload; surviving orphan incarnations are a separate compatibility concern (compatibility.md §11).

## 6.1. Page Control Runtime

The page runtime renders no controls, notifications or pills into the website. `src/entrypoints/content-runtime.ts` composes the transport, page translation controller and the nonvisual coordinator in `src/content/page-control/`. Popup controls communicate through the background; DOM translation and restoration remain content responsibilities.

The coordinator owns the selected pair and a generation-guarded translation intent. Translate accepts the intent immediately, calls `translation.page.start`, downloads missing resources through the existing page download operations and retries the start after completion. The intent and its download polling survive popup closure. Only an explicit Cancel, document disposal, permission teardown or SPA navigation cancels a pending start. Downloads remain ModelManager-owned and cancellation removes only this page's consumer. Changing selectors and querying state never download resources. Each accepted intent retains its language pair through resource polling, start retries and download cancellation, even when a site-preference command changes the selected pair meanwhile.

`translation.page.runtimeControlState` returns the coordinator phase and the controller snapshot. `translation.page.runtimeControl` accepts Translate, Cancel, Restore and Set auto-translate. Both require the current document session; the background forwards only to the active tab and verifies popup commands against `expectedTabId` and `sessionId`.

Automatic proposals are coordinated in the background after completed navigation, tab activation and window focus. Only the active page in the focused window can open the popup. The declared source language is compared with the browser UI language using the existing script/region-aware resolver. Unknown, ambiguous or unsupported sources remain silent, unless the user set a default source language in Settings: a page that declares nothing, or an unsupported language, is then treated as being in that default source. The same fallback decides the source shown in manually opened page controls. A manually opened popup can still select languages. A proposal never starts translation or downloads by itself.

A manually accepted translation is remembered per origin in `storage.local` (`page:autoTranslateSites`) as the accepted language pair. A later document of that origin whose page language resolves to the remembered source starts translation on its own once the runtime transport is running; a document that declares another language stays original. The page language is the declared language, or the default source language from Settings when the document declares nothing or an unsupported language. A hidden tab waits for its first activation before starting so a session restore does not queue every restored tab. Cancel and Restore consume that pending automatic start and remove the visibility listener; later activation cannot restart the cancelled document. Pages that already carry applied content are not started again. While the site preference is on, the page is not auto-offered and manual starts keep the remembered pair current.

The automatic-translation switch on the page screen sends `setAutoTranslate` with the currently selected pair: enabling stores the pair and allows auto-start, disabling stores an explicit opt-out (`null`) that a later manual translation does not turn back on. Turning the switch on for a site whose remembered source no longer matches the current page stores the pair selected on the screen. The Privacy section's clear action removes `page:autoTranslateSites` together with the other page-translation preferences.

Successfully enabling the preference updates the coordinator's selected pair for subsequent popup reads. Preference writes use a coordinator revision so stale completions or failures cannot overwrite a newer setting; an explicit opt-out blocks manual preference saves immediately, including while its storage write is pending.

`storage.session` records origins already offered during this browser session and per-document expansion preferences. Worker restarts preserve them. A browser rejection counts as an attempted offer and is not retried for that origin in the same session. An already open Glyphlet popup is not interrupted and does not consume the offer; a later automatic check can still show it. Stopping the background page controls invalidates pending automatic checks, including across a later restart; a check invalidated while storing its expansion marker removes that marker and cannot open the popup. `storage.local` preserves the auto-open switch, the per-site automatic translation map and the existing language/site suppression preferences. Site scope is the exact origin, including scheme and port. Manual translation bypasses suppression.

The runtime registers with `translation.page.hello`, re-registers after BFCache restoration and disposes on real unload. `ui.page.sync` replaces the old banner synchronization request. `ui.page.teardown` stops translation and restores the page after access revocation; partial restoration retains the runtime and document identity for another Restore through the popup. The removed `ui.banner.show` and `ui.banner.reveal` contracts have no replacement because controls now live entirely in the popup.

## 7. Page Translation Discovery and Segmentation

The `src/content/page-translation/` modules implement `page-translation.md` §2–§5 discovery and segmentation. They are composed by the page translation runtime; translation requests leave the content script through the controller and `translation.start`, not through the segmenter directly.

The discovery output is a flat token run: text tokens reference their source `Text` node and offset range, inline tokens mark allowlist element boundaries in source order. Every serialized payload is rebuilt from tokens; `outerHTML` is never used. Segments reference their source nodes exclusively through the in-memory snapshot; DOM nodes, source attributes, and page HTML never cross messaging.

Key semantics, each aligned with `page-translation.md`:

- **Language states** (§4.1–4.2): absence of `lang` inherits; a non-empty value sets the state; `lang=""` means unknown and does not inherit. State changes split runs at inline depth 0 and mark a `language` conflict inside serialized inline markup, where a clean split would reference one element from two segments — the conflict is confirmed only when the changed-language region carries meaningful content, so an empty, whitespace-only, or invisible-only region leaves the run intact. A lang element without meaningful content creates no boundary. A lang-carrying allowlist element becomes the run container and is never serialized; the same container ownership applies to `display: contents` elements; splits inside a container produce chunks sharing it.
- **Structural conflicts**: excluded elements and `br` inside open serialized inline markup cannot split the run without unbalanced markup, so the run is flagged `structure` and the segmenter drops conflicted runs entirely. Block-level content inside open serialized inline markup (for example whole-card links such as `<a><div><p>…</p></div></a>`) ends the inline serialization instead: the accumulated inline tokens are removed, the block becomes a normal boundary with its own run container, and the wrapper element stays untouched in the DOM, so linked cards translate without unbalanced markup or cloned anchors. Boundary events are resolved against the rejected element's own DOM position before handling, so an excluded sibling of a closed inline element does not falsely conflict.
- **Content detection**: runs, chunks, and language regions are tested for meaningful content with Unicode whitespace awareness (`\S`), so an NBSP-only run produces no segment. Preserved whitespace characters themselves are kept in the payload and keep inline pairs alive whenever they normalize to any emitted character — visible non-breaking spaces are never dropped from a segment that surrounds real text.
- **Visibility** (§3.3): `display: none` and `[hidden]` reject the subtree; `visibility: hidden` skips invisible text while the traversal continues, so allowlist markup stays intact and visible descendants (explicit `visibility: visible`) are included. Invisible inline pairs without visible content are removed before payload building.
- **Whitespace** (§2.5): normalization is a stream state carried across inline boundaries. Only HTML-collapsible ASCII whitespace collapses; NBSP, NNBSP, and other Unicode spaces are preserved; `pre-line` keeps newlines as forced line breaks — including at run edges, where edge trimming never removes them — and drops spaces adjacent to a segment break (including `\r\n` breaks, whose source range covers both characters); `pre`-like contexts are preserved verbatim; edge trimming follows the mode of the edge tokens and extends through inline wrappers, matching CSS collapsing at block edges.
- **Oversized splitting** (§5.2): sentence boundaries come from `Intl.Segmenter` with the segment's own language as the locale (runtime default when the language is unknown or the page-provided tag is invalid); boundaries are valid split points only at inline depth 0; chunk size is measured on the serialized payload. A sentence that alone exceeds the limit is isolated as its own oversized chunk and splitting continues after it; a chunk without a valid boundary stays oversized. Markers are renumbered per chunk, so an inline element never spans two segments.
- **Registry** (§12.1): `invalidate()` replaces the stored segment with a new immutable version (`generation + 1`); previously obtained references stay usable as older snapshots; `delete()` makes pending results inapplicable. The registry provides the invalidation mechanism only — DOM change detection belongs to the MutationObserver component (page-translation.md §9).
- **Cancellation**: the API is synchronous. An `AbortSignal` is honored before each phase; a pre-aborted signal rejects the pass without traversal. Mid-traversal interruption is impossible for a synchronous pass and is not claimed; chunked traversal is deferred until the scheduler integration defines backpressure requirements (page-translation.md §6.4).

These modules are unit-tested against jsdom; jsdom does not prove real-browser CSS visibility, computed-style inheritance, or `lang` resolution, so the live Chrome and Firefox smokes (2026-11-09 and the later banner smokes) remain the browser-level verification for this layer (compatibility.md §11).

### Per-site element rules

`src/shared/site-element-rules.ts` owns the stored shape (`ElementRule` lists keyed by origin, limits, parse guards) and the single serialized write path used by the background handlers. `src/content/element-rules/policy.ts` compiles the enabled selectors for one document, caches decisions per traversal, and reports an exclusion fingerprint used to decide whether a rule change alters the page's exclusions.

The content runtime loads the rules of its own origin at startup, subscribes to `storage.local` changes for `page:elementRules`, and hands the policy to `createSegmenter({ userExclusions })`. Discovery merges the policy into its hard exclusions, so a matching element is a run boundary and its subtree is untouched. A change that alters the exclusion fingerprint calls the controller's `refreshExclusions`, which restores applied content and re-runs the same pair; unchanged blocks come from the output cache.

`src/content/owned-ui.ts` tracks Glyphlet's own injected hosts so the picker (and its rule preview) is excluded from discovery even without its `data-glyphlet-ignore` attribute. `src/entrypoints/content-runtime.ts` answers `elementPicker.run` for its own document session: start replaces any running picker, stop removes it, and a confirmed selection is reported through `elementPicker.capture` for the background to store under the sender's origin.

## 8. Page Translation Renderer and Restoration

The `src/content/page-translation/renderer/` modules implement `page-translation.md` §8 (single Translated mode) and §10 (restoration). They are composed by the page translation controller (`src/content/page-translation/controller/`), which the content runtime mounts; the banner-driven live smokes exercise this path end-to-end.

| Module | Responsibility |
|---|---|
| `renderer.ts` | `createSegmentRenderer(view)`: dispatches by segment format, tracks applied segments in application order, exposes `apply`, `isSourceUnchanged`, `restoreSegment`, `restoreAll`, `discardSegment`. |
| `sanitizer.ts` | DOMPurify wrapper with the `security.md` §4.2 configuration; keeps the reference marker only for allowlisted tags whose marker value is in the current segment registry. |
| `structured-validation.ts` | Validates the sanitized fragment: allowlisted tags, exactly one resolvable marker per element, tag-name parity, no extra attributes, marker nesting compatible with the captured ancestor chains. |
| `text-application.ts` | Plain-text span engine: per-node records with the original value and per-segment spans in original-value coordinates, value assembly, freshness, restoration, tombstones. |
| `structured-builder.ts` | `buildPlan`/`commitPlan` split: a declarative plan created without DOM mutation, a journaled commit with rollback, and per-parent canonical range records. |
| `restoration.ts` | Combines structured and text restoration per segment, remembers terminal conflicts, aggregates `restoreAll` reports. |

Key semantics, each aligned with `page-translation.md`:

- **Plain-text application** (§8.2): only `Text` node values are mutated; the translation becomes a span on the first touched node and the remaining touched nodes are consumed as empty spans, assembled from the original value in original-value coordinates. Multi-node segments require adjacent ranges — an unrepresented node between them makes the segment unsupported. The renderer never moves a `Text` node on this path, so restoration needs no positional anchors.
- **Structured application** (§8.3): sanitize → validate → source-freshness → `buildPlan` → `commitPlan`. Original marked elements are moved by identity (attributes and listeners stay page-owned); translated words are new `Text` nodes created in the page document; the sanitized fragment itself is only read. The spanned container children must be exactly the segment's token children — an unrepresented node inside the range rejects the segment. A partially covered boundary `Text` node is kept in place and consumed through the span engine, so two chunks of one oversized run can share it.
- **Commit** (§8.6): freshness and the untracked-children check run immediately before mutation; every DOM and text-value operation is journaled with its inverse and rolled back in reverse order on a synchronous failure; records are registered only after success. A committed transaction records the removed children, the applied children, and the expected content of every renderer-created `Text` node.
- **Ownership records** (§10.2): each modified parent has a canonical ordered range list describing all of its current children (`intact` nodes and applied transactions). Restoration verifies the full projection against the live `childNodes`, plus the expected text values of the transactions being restored, before reattaching originals by reference.
- **Restoration** (§10): parents are restored deepest first and, within a parent, in reverse application order. A canonical-structure mismatch or a detached parent tombstones the whole record (all of its segments become unrestorable); an edited translated `Text` node conflicts only its own transaction, whose applied content becomes unmanaged. Conflict decisions are terminal: the restoration executor remembers conflicted segments and reports them on every later attempt without touching the DOM. `discardSegment` releases all references and forgets the conflict memory. Partial restoration is per parent: ancestors and unrelated segments restore when their own checks pass.
- **Generation contract**: the renderer checks DOM-level source freshness only. Verifying the segment's generation against the SegmentRegistry before `apply()` is the caller's responsibility (the future page-translation controller); the renderer never reads the registry.
- **Verified dependencies**: DOMPurify 3.4.17 (sanitizer tests pin the hook behavior, attribute stripping, and the inert fragment), and the pinned Bergamot v0.6.0 build preserves the reference marker through HTML translation for links and nested formatting (engine integration test).

These modules are unit-tested against jsdom with the same caveats as §7; live-browser verification is part of the first page-translation integration task (compatibility.md §11).

## 9. Page Translation Controller

The `src/content/page-translation/controller/` modules implement the page-level coordinator (page-translation.md §6–§9, §12–§13, issue #52). `content-wiring.ts` composes them with the ContentController and is wired from `src/entrypoints/content-runtime.ts`; the popup page screen is the user-facing trigger through the nonvisual coordinator. The controller stays `idle` until a caller invokes the page runtime.

| Module | Responsibility |
|---|---|
| `page-translation-controller.ts` | State machine (§13), stale-result validation (§12.1–12.2), restoration and re-translation transitions (§10.1), mutation-batch policies, SPA navigation (§9.7). |
| `translation-scheduler.ts` | Sequential queue with priorities, duplicate merging with per-subscriber fan-out, subscription-precise cancellation, queue flush limits (§6). |
| `mutation-handler.ts` | Observation mechanism (§9.1–9.6): batching, owned-operation attribution, URL-change signals. |
| `output-cache.ts` | Bounded in-memory cache keyed by request inputs (§12.5). |
| `language-compatibility.ts` | Primary-subtag compatibility between a segment's `lang` and the requested source language (§4). |

Key semantics, each aligned with `page-translation.md`:

- **States** (§13): `idle`, `detecting` (reserved for the deferred detector), `translating`, `translated`, `partially_translated`, `restoring`, `error`. The public state machine tracks execution only: `idle` means translation is inactive, not that the page is original — applied content and restoration conflicts are visible separately through the snapshot and survive `stop()`.
- **Result acceptance** (§12.1–12.2): a result applies only when its acceptance epoch, document generation, registry segment generation, and language pair all match the submission state; the renderer independently verifies DOM-level freshness in `apply()`. The acceptance epoch is incremented before every destructive transition (restore, stop, dispose, SPA navigation), so a result of the previous epoch can never reach `renderer.apply`.
- **Scheduling** (§6): one segment per `translation.start` with its own `requestId`; identical payloads merge into one request whose result fans out to all subscribed segments; cancelling one segment removes only its subscription, and the worker request is cancelled only when no subscriber remains; a cancelling operation cannot be joined. Queue limits count subscribed segments; overflow is lossless — the controller holds the segment in a pending pool and re-offers it as operations settle (re-validating it against the registry, so superseded segments are never dispatched), and user cancellation (stop, restore, navigation) clears the pool before cancelling the scheduler.
- **Segment outcomes** (§12, architecture.md §6.3): `applied`, `failed` (retryable — a renderer-rejected result is never cached, so `retry()` re-requests it from the engine), `skipped` (language-conflict segments and discovery-conflicted runs, not retried), `deferred` (not dispatched: cancellation, queue halt, stop — retryable). Runs excluded by discovery conflicts produce no segments and are counted per scan as `skipped`. `retry()` re-dispatches failed and deferred segments only, after re-validating them against the registry. Request-level failures (models, routes, transport) halt the queue into `error` while applied segments stay translated and restorable; segment-level renderer rejections never stop the run.
- **Restoration** (§10.1): re-translation restores applied content first; restoration conflicts do not block, because conflicted regions become unmanaged page content and are discovered again like any other text. A repeat request for the fully translated pair is a no-op; a partially translated page retries only its unprocessed segments.
- **Mutations** (§9): the handler coalesces records per node and flushes on the microtask boundary. Renderer-owned writes are attributed through the two renderer predicates and the renderer's owned-DOM-target sink and never trigger re-segmentation; website edits inside renderer-owned content remain restoration conflicts. Website text changes invalidate and re-segment their block; added clean regions are segmented without a full traversal (an added element is its own region, an added text node belongs to its block); regions intersecting renderer-owned content or existing segments are skipped conservatively — this check covers rescanned block containers too, so a container holding applied content is never re-segmented over rebuilt DOM; detached nodes drop their segments, and moved nodes are resolved by connectivity — pending segments re-validate, applied segments keep their transactions and answer to the renderer's own restoration checks. Attribute mutations (bounded filter incl. `aria-expanded`) trigger a visibility rescan of the nearest block container when the mutated element's own visibility flips, and additionally re-check hidden text-bearing elements that discovery reported and the controller tracks (bounded set): a tracked element revealed through an ancestor's class or aria change — a navigation dropdown opened on hover — is re-scanned by itself under a relaxed region check: the revealed region was hidden during every earlier scan, so ancestor containers that merely enclose it (the translated item around its dropdown) cannot overlap its text and do not block, while managed nodes and live containers inside it stay blocking.
- **SPA navigation** (§9.7): the MAIN-world history hook (`src/entrypoints/spa-hook.ts`) dispatches a contentless event after a successful `pushState`/`replaceState`; the controller also listens to `popstate`/`hashchange` and compares the URL at every mutation batch. A detected navigation invalidates the epoch, removes extension output, clears the registry, bumps the document generation and re-scans when a translation was active.
- **Output cache** (§12.5): keyed by source/target language, format and the serialized payload (already canonical by the serializer contract); the resolved route is stored as metadata only. Size-limited by entries and total characters.
- **Frames**: the background coordinates one tab run across accessible iframe documents. Each document owns a local controller; only frame 0 creates the nonvisual page coordinator. Injection targets individual documents/frames, never an `allFrames` batch. `translation.restore` without an explicit `frameId` still addresses frame 0; the tab-level `translation.page.restore` restores all participants (page-translation.md §17).
- **Lifecycle**: `dispose()` runs on a real unload (`pagehide` with `persisted === false`); a back-forward cache suspension keeps the context alive (content.md §2).

These modules are unit-tested against jsdom, and the content-background path is covered end-to-end through the memory bus with the production sender policy (controller `e2e.integration.test.ts`). Live-browser verification of the SPA hook mechanism passed in both browsers (2026-11-09): Chrome (headless, CDP-driven) proved the hook is installed in the MAIN world on a matched page, preserves `pushState`/`replaceState` return values, arguments and exceptions, and delivers the event into the content script's isolated world, which reads the current `location.href`; Firefox (temporary add-on via geckodriver) proved the same main-world hook mechanics. The remaining live-browser item is the full translation flow, which needs the user-facing trigger (popup).

### Iframe runtime lifecycle

`content-runtime.ts` starts the translation runtime in each injected document. Child documents skip popup coordination and automatic-offer logic. Their iframe observer runs only while translation is enabled; local navigation/restoration and stale-result checks remain in the page controller. The top-frame coordinator's `tab-translation-controls.ts` caches an aggregate snapshot obtained from background and makes stop/restore asynchronous. State polling is single-flight and ignores responses preceding a newer UI operation.

The controller retains legacy `stop()` for local operation interruption and exposes `cancel()` for disabling automatic translation. `cancel()` retains DOM restoration/navigation tracking but does not enqueue dynamic text after cancellation. A subsequent explicit start enables translation again.
