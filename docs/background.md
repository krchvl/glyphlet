# Background Runtime

This document describes the implementation of the background runtime: the BackgroundController, the MessageRouter, and their interaction with the transport layer. The component boundaries follow `architecture.md` §2.3 and §3.1.

## 1. Components

| Component | Location | Responsibility |
|---|---|---|
| Transport | `src/shared/transport/` | Message exchange, incoming message validation, handler invocation, error mapping. See `transport.md`. |
| MessageRouter | `src/background/message-router.ts` | Owns the background transport instance, exposes the handler registration and event publishing APIs, owns the transport lifetime. |
| BackgroundController | `src/background/background-controller.ts` | Lifecycle of the background infrastructure: start and destroy. |
| Background entrypoint | `src/entrypoints/background.ts` | Starts the controller when the browser creates the background context. |

The MessageRouter does not process incoming messages. Validation, dispatching to registered handlers, and error mapping stay at the transport boundary (`transport.md` §5). The router adds ownership and a single registration point; it must not duplicate transport behavior such as a second dispatch mechanism, re-validation, or its own error mapping.

## 2. Initialization and Lifecycle

The entrypoint creates the controller and calls `start()` synchronously inside `defineBackground`. The transport and its channel listener are therefore registered synchronously during background context initialization (`compatibility.md` §4.1, `transport.md` §8), which keeps the context reachable after service worker suspension and wake-up.

The controller lifecycle contract:

- `start()` creates the MessageRouter synchronously and is idempotent: calling it while running is a no-op — the router, its channel listener, and registered handlers are not duplicated.
- `start()` is atomic: if handler registration fails, the created router is destroyed and the error propagates; the controller remains restartable.
- `destroy()` is asynchronous, idempotent and safe to call before `start()`. It destroys the router and then awaits the `onDestroy` hook once; concurrent callers await the same cleanup, a later call performs no further work, and a hook error propagates to every caller. The hook fires only for a controller that is currently started.
- After `destroy()`, `start()` is allowed again and creates a fresh router; the hook is re-armed for the next destroy. Services whose `destroy()` is terminal must therefore be created inside the `registerHandlers` closure, so every start receives fresh instances.

The background context may be terminated and recreated at any time (`architecture.md` §2.3). The runtime holds no state that must survive a restart: every context start rebuilds the router and re-registers handlers. In-memory state must not be treated as persistent.

Handler registration is the single extension point: `createBackgroundController({ registerHandlers, senderPolicy })` receives the router and registers request handlers for the request types the background owns. The engine handlers (`engine.*`, `register-engine-handlers.ts`), the model handlers (`model.*`, `register-model-handlers.ts`), and the translation handlers (`translation.start`/`translation.cancel` through `register-translation-handlers.ts`, plus the tab-addressed `translation.restore` forwarder) are registered through this point; their allowed senders are the `translation.*` entries of the sender policy (§3). SettingsService, and DictionaryService will follow when implemented.

The entrypoint additionally wires the shared `ModelUsageCoordinator`: translation acquires leases on the models it uses, and `model.delete` marks the model as deleting, drains the leases and unloads it through a composed EngineHost hook inside the per-model lock (`models.md` §10.1). Model file reading for the engine is composed at the engine contexts: the offscreen document injects `createModelFileReader` directly, and the Firefox background factory composes it through `createBackgroundEngineHost` (`bergamot.md` §15.7).

Domain components that must emit events publish them through the router: `MessageRouter.publish(type, payload)` delegates to `transport.publish` and is rejected with `MessageRouter has been destroyed.` after teardown. Publishing stays best-effort (`transport.md` §4): broadcast events reach extension pages, while content scripts receive download state through `model.operation.status` requests until tab/frame-addressed delivery exists.

`onDestroy` is the teardown counterpart: `createBackgroundController({ onDestroy })` registers cleanup that runs when a started controller is destroyed. The engine host adapter uses it to release the hosting context wiring (see `bergamot.md` §15), and the ModelManager uses it to abort active downloads and close the model database without recording user cancellations — unfinished operations are reconciled as `interrupted` on the next start (`models.md` §9.4, `protocol.md` §11.3).

## 3. Sender Metadata and Authorization

Sender metadata provided by the browser is propagated to the handler boundary: the transport normalizes the raw `runtime.MessageSender` and every handler receives `{ requestId, sender }` (`transport.md` §3). Authorization is enforced by a per-request-type sender policy at the transport boundary, after message validation and before handler invocation.

The background policy (`src/background/sender-policy.ts`, `transport.md` §3) is **fail-closed**: the router is created with the policy map, and a request type without an explicit entry is denied for every sender. Denied requests are not executed and receive no response (`protocol.md` §12). The current allowlist:

| Request types | Allowed senders |
|---|---|
| `engine.initialize`, `engine.dispose`, `engine.status` | Extension-internal contexts only (`isInternalExtensionSender`: the browser-provided sender id must match the extension, and a present `origin` must equal the extension origin; the URL is a fallback only when no origin is provided). Content scripts share the extension id but carry the page origin, so they are denied. |
| `model.download`, `model.cancelDownload`, `model.delete` | Extension-internal contexts only — a content script must not trigger network downloads or storage mutations (`security.md` §3.2). |
| `model.check`, `model.operation.status` | Any sender. Content scripts use them to check model availability and recover operation state. |
| `translation.start`, `translation.cancel` | Content script senders only (`isContentScriptSender`: a tab sender that is not extension-internal). The sender owns the page DOM it asks to translate, so the page-translation flow is initiated from the content script; extension-internal contexts are denied because they hold no page segments. |
| `translation.text.start`, `translation.text.cancel` | Extension-internal contexts only — the popup's direct text-translation surface (protocol.md §6.7). Content scripts are denied: typed text is popup-owned, and the cancel payload addresses only the caller's own requestId. |
| `translation.restore` | Extension-internal contexts only. Restoration runs Background→Content: an internal context (today the tests and probes, later the popup) asks the background to route the request to the addressed tab, and the content script answers with its own verdict (protocol.md §6.1). |
| `catalog.pairStatuses` | Extension-internal contexts only — the popup reads per-pair model readiness for the picker's info-pane badge (protocol.md §6.5). `model.check` stays the single source of per-model status; `catalog.pairStatuses` only aggregates it over direct routes and reports a boolean per pair. |
| `catalog.languages`, `translation.page.start`, `translation.page.prepare`, `translation.page.state`, `translation.page.cancel`, `translation.page.restore` | Extension-internal contexts only — the extension's page-translation surface (protocol.md §6.5), used by the popup in issue #53 and by the planned "Translate?" page banner. The caller never passes a tab id: the background resolves the active tab itself and reports it back, so these requests cannot address a tab the user is not looking at. The inner Background→Content requests (`translation.resolveSource`, `translation.startPage`, `translation.stateQuery`, `translation.stopPage`, `translation.restore`) are not inbound to the background router and deliberately have no policy entries; they travel over tab-addressed delivery, which only the extension itself can write to (a web page cannot call `tabs.sendMessage`). |
| `ui.banner.show` | Extension-internal contexts only — the temporary page-banner UI mount (protocol.md §6.8). The background resolves the active tab and injects `/banner-runtime.js`; it does not start translation, call the TranslationService, or download models. Content scripts and web pages are denied. |

Consequences for current and future handlers:

- Handlers must not treat incoming messages as trusted only because they passed protocol validation (`security.md` §3.2); the policy decides whether a sender may invoke a type at all.
- A newly implemented request type is unreachable behind the router until its policy entry is added deliberately. New context-dependent operations must state their allowed senders in `createBackgroundSenderPolicy`.
- The TranslationService handlers are registered behind the router (issue #52): `translation.start`/`translation.cancel` are served for content script senders, and the `translation.restore` forwarder routes the request to the addressed tab and frame through tab/frame-addressed delivery (`transport.md` §9), relaying the content-side verdict unchanged. The internal `engine.loadModel`/`engine.translate`/`engine.unloadModel`/`engine.cancelTranslation` requests are not registered behind the router and deliberately have no policy entries; they travel only between the background adapter and the trusted-sender-guarded offscreen bridge (`protocol.md` §6.3, `bergamot.md` §15.5).
- The page translation handlers (issue #53) register `catalog.languages` and the `translation.page.*` requests; each page request resolves the active tab, verifies the popup's `expectedTabId` echo, injects the unlisted content scripts on demand (`src/background/inject-content-scripts.ts`, activeTab model) and forwards the inner request to that tab, relaying the content-side answer. `translation.page.start` and `translation.page.prepare` run the direct-route and model preflight before anything touches the page (`protocol.md` §6.5, `page-translation.md` §5).
- The temporary page-banner handler (`src/background/ui/register-banner-handlers.ts`) registers `ui.banner.show` separately from the translation handlers. It uses `resolveActiveTab` and a dedicated `src/background/ui/inject-banner-runtime.ts` injector for `/banner-runtime.js`; it has no TranslationService, ModelManager, or EngineHost dependency. Injection failures are mapped to the structured `injection-failed` result (protocol.md §6.8).
- The popup text handlers reuse the same `TranslationService` through `translation.text.start`/`translation.text.cancel`; the start maps the popup payload onto the single-segment text shape and passes the envelope requestId as both `segmentId` and the service operation key. Missing models surface as `MODEL_NOT_FOUND` with `operationId` entries; the popup drives downloads and waits through `model.operation.status`/`model.check` (protocol.md §6.7).

## 4. Unknown Messages

Unknown requests are rejected and invalid messages are handled at the transport boundary according to `protocol.md` §12 and `transport.md` §5:

- A request type outside the contract is answered with `UNKNOWN_MESSAGE_TYPE`.
- A message without a usable `requestId` is ignored; no response is sent.
- An unsupported protocol version is answered with `UNSUPPORTED_PROTOCOL_VERSION`.
- A known type with a broken payload is answered with `INVALID_PAYLOAD`.
- A known type without a registered handler is answered with silence.

## 5. Deferred

- Publishing `translation.progress` to a tab: the event contract exists (`protocol.md` §6.1) and tab/frame-addressed delivery is implemented (`transport.md` §9), but there is no user interface yet to consume per-request progress, and each `translation.start` currently carries exactly one segment. Publishing follows when a consumer exists.
- Document-scoped authorization will additionally need `documentId` — a tab/frame pair does not identify a document across navigations (`transport.md` §3, §9).
- Registration of the remaining domain services (SettingsService, DictionaryService). Operation recovery orchestration arrived with the ModelManager (`protocol.md` §11.3): the manager reconciles unfinished operations during its lazy initialization, before any `model.*` handler is served.
