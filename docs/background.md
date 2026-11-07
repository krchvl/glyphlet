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

Handler registration is the single extension point: `createBackgroundController({ registerHandlers })` receives the router and registers request handlers for the request types the background owns. The engine handlers (`engine.*`, `register-engine-handlers.ts`) and the model handlers (`model.*`, `register-model-handlers.ts`) are registered through this point. The TranslationService (`src/background/translation/translation-service.ts`, issue #47) is implemented together with its handler registration module (`register-translation-handlers.ts`), but the module is deliberately **not wired** here: registration behind the public router waits for sender authorization (§3, issue #57). SettingsService, and DictionaryService will follow when implemented.

The entrypoint additionally wires the shared `ModelUsageCoordinator`: translation acquires leases on the models it uses, and `model.delete` marks the model as deleting, drains the leases and unloads it through a composed EngineHost hook inside the per-model lock (`models.md` §10.1). Model file reading for the engine is composed at the engine contexts: the offscreen document injects `createModelFileReader` directly, and the Firefox background factory composes it through `createBackgroundEngineHost` (`bergamot.md` §15.7).

Domain components that must emit events publish them through the router: `MessageRouter.publish(type, payload)` delegates to `transport.publish` and is rejected with `MessageRouter has been destroyed.` after teardown. Publishing stays best-effort (`transport.md` §4): broadcast events reach extension pages, while content scripts receive download state through `model.operation.status` requests until tab/frame-addressed delivery exists.

`onDestroy` is the teardown counterpart: `createBackgroundController({ onDestroy })` registers cleanup that runs when a started controller is destroyed. The engine host adapter uses it to release the hosting context wiring (see `bergamot.md` §15), and the ModelManager uses it to abort active downloads and close the model database without recording user cancellations — unfinished operations are reconciled as `interrupted` on the next start (`models.md` §9.4, `protocol.md` §11.3).

## 3. Sender Metadata and Authorization

The current implementation does not provide sender-aware authorization. Sender metadata provided by the browser is not propagated to handlers.

Consequences for current and future handlers:

- Handlers must not treat incoming messages as trusted only because they passed protocol validation (`security.md` §3.2).
- Until sender verification exists, no operations whose access depends on the initiating context (popup, content script, internal context) may be implemented behind the router.
- The TranslationService follows this rule: its handlers exist and are tested (`register-translation-handlers.ts`) but are not registered, so no context can reach translation through the router yet (issue #57). The internal `engine.loadModel`/`engine.translate`/`engine.unloadModel`/`engine.cancelTranslation` requests are likewise not registered behind the router; they travel only between the background adapter and the trusted-sender-guarded offscreen bridge (`protocol.md` §6.3, `bergamot.md` §15.5).

## 4. Unknown Messages

Unknown requests are rejected and invalid messages are handled at the transport boundary according to `protocol.md` §12 and `transport.md` §5:

- A request type outside the contract is answered with `UNKNOWN_MESSAGE_TYPE`.
- A message without a usable `requestId` is ignored; no response is sent.
- An unsupported protocol version is answered with `UNSUPPORTED_PROTOCOL_VERSION`.
- A known type with a broken payload is answered with `INVALID_PAYLOAD`.
- A known type without a registered handler is answered with silence.

## 5. Deferred

- Sender metadata propagation and per-sender authorization (`security.md` §3.2). This gates the registration of the translation handlers: the TranslationService and its registration module are implemented (issue #47) but not wired into the router until senders can be authorized.
- Addressing events to specific tabs and frames (`transport.md` §1). This gates `translation.restore` and `translation.progress` publishing: without tab/frame addressing the restore request cannot be routed and progress events would broadcast to every context.
- Registration of the remaining domain services (SettingsService, DictionaryService). Operation recovery orchestration arrived with the ModelManager (`protocol.md` §11.3): the manager reconciles unfinished operations during its lazy initialization, before any `model.*` handler is served.
