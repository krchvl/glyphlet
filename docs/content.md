# Content Script Runtime

This document describes the implementation of the content script runtime: the ContentController and its interaction with the transport layer. The component boundaries follow `architecture.md` §2.2 and §3.2.

## 1. Components

| Component | Location | Responsibility |
|---|---|---|
| Transport | `src/shared/transport/` | Message exchange, incoming message validation, handler invocation, error mapping. See `transport.md`. |
| ContentController | `src/content/content-controller.ts` | Owns the content script transport instance, exposes typed requests to Background, incoming handler registration, and event subscription. |
| Content entrypoint | `src/entrypoints/content-runtime.ts` | Starts the controller and the page banner when the background injects the content runtime into a page. |
| Element policy | `src/content/page-translation/element-policy.ts` | Classification tables: inline allowlist (security.md §4.2), excluded elements, transparent metadata elements, block boundaries, marker attribute names. |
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

## 6.1. Page Banner UI Runtime

The banner is part of `src/entrypoints/content-runtime.ts`; there is no separate banner bundle or transport. The background injects the runtime on completed page navigations while full `http://*/*` + `https://*/*` access is granted, and synchronizes or tears down open tabs on permission grant/revoke. The internal `ui.banner.show` and `ui.banner.sync` requests remain available for manual control. All paths use the shared injector, which installs `/spa-hook.js` in `MAIN` where supported and `/content-runtime.js` in `ISOLATED`. A bootstrap flag selects `manual` or `automatic` mode before the runtime starts; manual mode skips auto-show and waits for `ui.banner.reveal`. The install guard and the extracted composition keep exactly one controller, one transport and one banner host per document.

`src/content/page-banner/mount-page-banner.tsx` creates a `glyphlet-page-banner` host as a direct child of `document.documentElement`, marks it `data-glyphlet-ignore`, attaches a closed Shadow DOM (the page cannot reach the controls through `host.shadowRoot`), and mounts the React banner into it. Tokens and base styles are scoped to an inner `.gl-page-banner-shadow-root` wrapper (`lang="en"`, `dir="ltr"`), not to `:root`; the styles are applied with Constructable Stylesheets when available and a `<style>` fallback otherwise. The host is fixed above page content with `pointer-events: none`, while the banner, menus, and picker overlay opt back into pointer events.

Auto-show compares the page's declared language with the browser UI language (`browser.i18n.getUILanguage`) through a script- and region-aware resolver: exact tag, then `language-script`, then an unambiguous primary-language fallback. A bare ambiguous language such as `zh` against both `zh-hans` and `zh-hant`, or `pt-PT` against only `pt-BR`, is not guessed. The banner appears when the declared language resolves to a supported source (a direct executable pair exists from it), the browser UI language does not match the page language, and the page is not suppressed — even when the browser language itself has no direct pair from that source. The target control defaults to the browser language when a pair from the source exists and otherwise falls back to a supported target; the picker offers only targets the source actually pairs with. Evaluation runs once per document; SPA updates of `documentElement.lang` are not re-evaluated. Manual reveal bypasses suppression but does not clear it.

The context menu persists two preferences in `storage.local`: `banner:neverTranslateLanguages` (canonical language codes) and `banner:siteSnoozes` (`origin → expiry timestamp | null`, where `null` means forever). Malformed entries are ignored and expired snoozes are pruned lazily. A write failure keeps the banner visible and shows “Couldn’t save this preference.” instead of pretending success.

The content controller remains the single source of truth for translation state. The banner stores only language selection, pre-start phases, a pending intent and a restore warning. Translate creates an intent, calls the page preflight, downloads missing models through `translation.page.download`, polls `translation.page.downloadStatus`, and repeats `prepare` once the operations settle before starting again. Only an active intent may auto-start after a download: closing the banner during preparation or download invalidates it, while closing during an active translation only hides the banner. Cancel keeps applied content, Restore reports partial restoration, and reopening the banner reads the controller snapshot instead of creating a new controller. Save errors, downloaded-model failures and restore conflicts are surfaced without exposing model ids or engine details.

While the work runs (`preparing`, `downloading`, `translating`) the full banner stays on screen without its phase button and status line — the status pill below it carries the message — keeping Cancel (preparation and translation) and Close. The pill tracks the banner's measured height and shows the phase status (`Downloading the translation model…` / `Translating…`) with a spinner. During translation its 1px border fills from the bottom centre toward the edges and up with the settled/outstanding segment progress from the controller snapshot. Close keeps the documented close semantics: it invalidates a pending intent (aborting the download) or just hides the banner during an active translation.

The translated and translation-partial states render actions only: the `Page translated.` status line and the translation-partial notice are not shown (product decision, 2026-11-21). Restore conflicts (`Some parts of the page could not be restored.`), errors and the unsupported-pair warning keep their status lines.

The runtime registers its document session with `translation.page.hello`; forwarded page requests carry the id and a mismatch is rejected with `STALE_DOCUMENT_SESSION`. The session is re-registered after a BFCache restore without reinitializing the controller. On a real unload the runtime disposes. When page access is revoked, `ui.banner.teardown` invalidates the intent, stops translation, restores the DOM and disposes; a partial restoration keeps the renderer state and the banner available for another Restore.

Menus and the full language picker stay inside the shadow root. A custom `ShadowMenuPortal` ports Headless UI menu items into the shadow overlay container and positions them from the trigger rect; Headless UI `Portal.Group`/`anchor` portals are deliberately not used. The full picker uses a shadow-root `LanguagePickerOverlay` (owned by `src/widgets/language-picker/`) with a native React portal, Headless UI `FocusTrap` (`TabLock`), Escape/backdrop close, focus restoration, and scroll-lock restoration. `LanguagePicker` itself already renders its Combobox options in place. The overlay requests `catalog.pairStatuses` lazily when it opens and refreshes it after a model download settles, so the status card and download badges match the popup without running the aggregate on every page load.

Closing runs the reverse of the entrance animation: the store keeps the banner mounted in an `exiting` state, completes on the `gl-page-banner-exit` animation event (with a timer fallback), and hides immediately when the user prefers reduced motion; a repeated show during the exit cancels it.

Transient confirmations use a status pill on the same anchor: a successful “Never translate” save shows `Never translate <language>.` and a successful site snooze shows `Hidden for this site.` after the banner finishes hiding; a successful in-banner restore shows `Original page restored.` as a success pill below the banner while it stays visible. There is no undo; clearing these preferences happens in the popup's Privacy section. Pills live ~5 seconds, leave through a short exit animation (immediately under reduced motion), and are cleared when the banner is revealed again.

Known limitations: the wrapper's `data-theme` follows the user's theme preference through the banner theme controller (System tracks `prefers-color-scheme` live, storage changes apply while the banner is visible), but the page behind the banner is never themed by Glyphlet. Pages with strict `style-src` CSP rely on Constructable Stylesheets (verified in Chrome; the `<style>` fallback may be blocked by the page). The fixed host cannot cover browser top-layer surfaces such as a native `<dialog>`; Shadow DOM is not a security boundary and the page can remove or restyle the host. Auto-show requires declared `documentElement.lang`; content-based detection remains deferred (Q-09). Firefox treats MV3 host permissions as ad hoc, so injection stays off until the user grants them through the browser's extension UI. The popup's Privacy section clears Never translate and site snoozes; the popup does not expose a manual reveal. The content runtime contains the React banner, and with granted access it is injected into every http/https page.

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

The `src/content/page-translation/controller/` modules implement the page-level coordinator (page-translation.md §6–§9, §12–§13, issue #52). `content-wiring.ts` composes them with the ContentController and is wired from `src/entrypoints/content-runtime.ts`; the page banner is the user-facing trigger through `translation.page.start`. The controller stays `idle` until a caller invokes the page runtime.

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
- **Frames**: the background coordinates one tab run across accessible iframe documents. Each document owns a local controller; only frame 0 mounts a banner. Injection targets individual documents/frames, never an `allFrames` batch. `translation.restore` without an explicit `frameId` still addresses frame 0; the tab-level `translation.page.restore` restores all participants (page-translation.md §17).
- **Lifecycle**: `dispose()` runs on a real unload (`pagehide` with `persisted === false`); a back-forward cache suspension keeps the context alive (content.md §2).

These modules are unit-tested against jsdom, and the content-background path is covered end-to-end through the memory bus with the production sender policy (controller `e2e.integration.test.ts`). Live-browser verification of the SPA hook mechanism passed in both browsers (2026-11-09): Chrome (headless, CDP-driven) proved the hook is installed in the MAIN world on a matched page, preserves `pushState`/`replaceState` return values, arguments and exceptions, and delivers the event into the content script's isolated world, which reads the current `location.href`; Firefox (temporary add-on via geckodriver) proved the same main-world hook mechanics. The remaining live-browser item is the full translation flow, which needs the user-facing trigger (popup).

### Iframe runtime lifecycle

`content-runtime.ts` starts the translation runtime in each injected document. Child documents skip React banner mounting and auto-show logic. Their iframe observer runs only while translation is enabled; local navigation/restoration and stale-result checks remain in the page controller. The banner's `tab-translation-controls.ts` caches an aggregate snapshot obtained from background and makes stop/restore asynchronous. State polling is single-flight and ignores responses preceding a newer UI operation.

The controller retains legacy `stop()` for local operation interruption and exposes `cancel()` for disabling automatic translation. `cancel()` retains DOM restoration/navigation tracking but does not enqueue dynamic text after cancellation. A subsequent explicit start enables translation again.
