# Transport Layer

Implementation documentation for the browser transport abstraction required by `docs/protocol.md` §2.2. Protocol contracts, envelope structure, identifier semantics, timeouts policy, and error taxonomy are defined in `docs/protocol.md`; this document covers how the transport layer implements them.

Implementation: `src/shared/transport/`.

## 1. Scope and Boundary

The transport layer is responsible for delivery, validation at the transport boundary, request-response correlation, timeouts and cancellation, event fan-out, and cleanup.

The transport layer is **not** responsible for addressing. It does not choose a recipient: `runtime.sendMessage` is a broadcast medium that reaches every extension context except the sender. Addressing specific contexts, tabs, or frames (for example `tabs.sendMessage` for content scripts) belongs to the routing layer built on top of the transport (§9).

Consequences of the broadcast model, and the rules that keep it deterministic:

- A context answers a request only if it has registered a handler for that request type. A known request type without a registered handler is answered with **silence** so that only the intended recipient responds.
- A request type outside `REQUEST_TYPES` is answered with `UNKNOWN_MESSAGE_TYPE`, as required by `docs/protocol.md` §12.1.
- If no context claims a request, the sending promise resolves without a response and the sender receives `TRANSPORT_ERROR` ("Received no response for the request."). This is faster feedback than a timeout and does not depend on any timeout value.
- Events are delivered to every context that has subscribed listeners. Content scripts do not receive `runtime.sendMessage` events; tab-targeted event delivery is part of the routing layer (§9).

## 2. Delivery Mechanism

One-shot `browser.runtime.sendMessage` / `browser.runtime.onMessage`. Long-lived ports (`runtime.connect`) are deliberately not used:

- All MVP flows are request-response exchanges and periodic events, not streaming.
- A delivery failure is directly observable as a rejected send promise and maps to `TRANSPORT_ERROR`.
- Compatibility.md §4.1 requires runtime messaging for Offscreen Document communication.
- Service worker suspension kills a port and a pending one-shot response alike, so ports add lifecycle complexity without a reliability gain.

The core (`transport.ts`) is browser-independent. It depends only on the `TransportChannel` interface, so a port-based or `Worker.postMessage` channel can be added later without changing the core.

### 2.1. TransportChannel

```ts
type TransportChannel = {
	send(message: unknown): Promise<unknown>;
	onMessage(listener: TransportChannelListener): () => void;
};
```

- `send` resolves with the response value and rejects on delivery failure.
- `onMessage` registers a listener `(message, sender, respond) => boolean | void`, where `sender` is the normalized browser-provided sender (`undefined` when the delivering channel provides none). The listener returns `true` if and only if it has called or will call `respond`. The response is sent exactly once; later `respond` calls are ignored.

Adapters:

- `channels/chrome.ts` — `createChromeAdapter()` over the native `browser.runtime` messaging APIs in Chromium builds.
- `channels/firefox.ts` — `createFirefoxAdapter()` over the native `browser.runtime` messaging APIs in Firefox builds.
- `channels/runtime.ts` — `createRuntimeChannel()` selects the adapter for the WXT build target (`import.meta.env.BROWSER`). An unknown build target throws instead of silently falling back to another adapter.
- `channels/delivery-failures.ts` — the per-browser delivery-failure pattern tables and classifier factories shared by the runtime adapters and the tab routing channel (§9). The tables stay internal to this module.
- `testing.ts` — `createMemoryBus()` / `createMemoryChannelPair()` for tests. Not exported from the module barrel.

### 2.2. MessagingAdapter

Browser-specific messaging behavior is isolated behind the `MessagingAdapter` interface (`channels/adapter.ts`):

```ts
type MessagingAdapter = {
	readonly id: 'chrome' | 'firefox';
	sendMessage(message: unknown): Promise<unknown>;
	addMessageListener(listener: RawRuntimeListener): () => void;
	classifyDeliveryError(cause: unknown): DeliveryFailureKind;
};
```

`sendMessage` rejects on a delivery failure. On success it resolves with whatever the browser returned, which can be `undefined` when no receiver answered; the resolution value is opaque, and response validation stays in the transport core.

`classifyDeliveryError` normalizes the cause (message text, lower case, collapsed whitespace) and matches characteristic fragments, not full strings. A closed message port or channel, or a disconnected message manager — the receiver may have processed the request, but the response was lost — is classified as `response-channel-closed`. Chrome reports this situation as "The message port closed before a response was received." or, in newer builds, "The message channel closed before a response was received."; Firefox reports it as "Message manager disconnected". Unrecognized causes fall back to `unknown`. Classification never throws.

`createAdapterChannel(adapter)` builds the `TransportChannel` on top of an adapter and owns the shared response mechanics:

- Async responses use the callback contract (`return true` plus the `sendResponse` argument). Chrome's native `runtime.onMessage` does not resolve listener promises, and WXT's `browser` export is the native API, not the polyfill. Firefox natively supports promise-returning listeners, but the portable callback contract is used so both adapters share the same response mechanics; this contract is also what the WXT test fake (`fakeBrowser`) implements.
- `respond` fires exactly once; repeated calls are ignored.
- The channel returns `true` only for messages it will answer (listener returned `true` or already responded), so it never claims the response channel of other listeners in the same context.
- A listener that throws synchronously without having responded does not claim the response channel; the sender observes the missing response instead of a hanging request.
- The raw browser sender is normalized once at the channel boundary into the transport-level `RequestSender` (`sender.ts`): `extensionId` from `sender.id`, `origin` from `sender.origin`, `url` from `sender.url`, `tabId` from the nested `sender.tab.id`, `frameId` from `sender.frameId`. Every field is extracted defensively; the normalized sender is what the trusted-sender predicate, the sender policy, and the handler context all see.
- A failed `send` rejects with a `TransportDeliveryError` carrying the classified `kind` and the adapter `id`.

## 3. Interface

`createTransport(channel)` returns:

| Member | Behavior |
|---|---|
| `send(type, payload, options?)` | Sends a request created by `createRequestMessage`, awaits the correlated response, resolves with the response data or rejects with the `ProtocolError` from the response. Types are inferred from `RequestMap` (`docs/protocol.md` §13). |
| `publish(type, payload)` | Sends an event created by `createEventMessage`. Best-effort (`docs/protocol.md` §7.7): resolution means the delivery attempt finished, not that any subscriber received or processed the event. Delivery failures are suppressed. |
| `onRequest(type, handler)` | Registers the handler for a request type. Registering a second handler for the same type throws; re-registration is allowed only after unsubscribing. Returns an unsubscribe function. |
| `onEvent(type, listener)` | Subscribes to an event type. Returns an unsubscribe function. A throwing listener is isolated and must not break delivery to other listeners. |
| `destroy()` | Idempotent. Unsubscribes from the channel, rejects all pending requests with `REQUEST_CANCELLED`, and removes all handlers and listeners. |

`send` options:

- `timeoutMs` — explicit timeout; `null` disables the timeout. Default: `DEFAULT_REQUEST_TIMEOUTS_MS[type]`.
- `signal` — `AbortSignal`. An already-aborted signal rejects with `REQUEST_CANCELLED` before anything is sent.
- `requestId` — overrides the generated envelope requestId. Used when the receiver must correlate the request with an earlier one by identity — e.g. `engine.translate` carries the originating `translation.start` requestId so the worker-side cancel can target it (`docs/protocol.md` §6.3). The value must be unique among the sending transport's pending requests.

Handlers receive a request context as their second argument: `{ requestId, sender }` — the envelope `requestId` of the incoming request and the normalized browser-provided sender (`undefined` when the delivering channel provides none, as the memory test bus does by default). Handlers that start long-running work correlated by identity (a translation started by `translation.start` and cancelled via `translation.cancel` with `targetRequestId`) read the requestId from the context instead of duplicating the id into the payload (`docs/protocol.md` §3.2). `documentId` is not carried yet; a tab/frame pair is not a stable document identity across navigations, so document-scoped authorization must not be built on tab/frame alone when the translation handlers are wired.

### Sender policy

`createTransport(channel, options?)` accepts an optional `senderPolicy: SenderPolicyMap` — a per-request-type map of predicates over the normalized sender. The policy runs at the transport boundary before any response is emitted: a request whose type belongs to the contract is policy-gated first, so a denied sender receives silence regardless of payload validity — including `INVALID_PAYLOAD` and `UNSUPPORTED_PROTOCOL_VERSION` — and cannot distinguish a policy rejection from an unregistered handler (`protocol.md` §12.3). Validation, handler lookup, and invocation follow only for permitted senders; unknown types keep the §12.1 behavior for every sender.

- **Fail-closed.** When a policy map is configured, a request type without an explicit entry is denied for every sender. The map is an allowlist, not a denylist: a newly added request type stays unreachable until a policy decision is made for it.
- An entry whose predicate rejects the sender denies the request the same way.
- **Denied requests are not executed and receive no response.** The channel does not claim the response channel, so the sender observes a missing response — the same behavior as the channel-level trusted-sender guard. This is deliberately distinct from a handler failure, which is answered with a structured protocol error (`protocol.md` §12).
- A transport created without a policy map allows every validated request; the transport core stays generic, and the authorization decision belongs to the context that owns the router (`background.md` §3).

## 4. Timeouts

Defaults follow `docs/protocol.md` §10 and are initial implementation defaults, not protocol guarantees.

| Request type | Default timeout |
|---|---|
| `catalog.pairStatuses` | 10 s |
| `model.check` | 5 s |
| `engine.status` | 5 s |
| `model.operation.status` | 5 s |
| `engine.initialize` | 60 s |
| `translation.start` | 300 s |
| `translation.text.start` | 300 s |
| `translation.text.cancel` | 5 s |
| `model.delete` | 10 s |
| `translation.cancel` | 5 s |
| `model.download` | none |

Assumptions not covered by the protocol table:

- `translation.restore` — 30 s, reusing the translation timeout.
- `engine.dispose` — 10 s; no row exists in `docs/protocol.md` §10.
- `model.cancelDownload` uses the protocol's cancellation request timeout (5 s); it has no separate row.

Timeout semantics follow §10.1: the sender stops waiting, the pending entry is removed, and the remote operation is not terminated. A late response after a timeout, cancellation, or any other settlement is ignored.

## 5. Validation and Error Mapping

All incoming messages are treated as untrusted input (`docs/protocol.md` §14) and validated at the transport boundary with the shared validators:

- Responses: `validateResponseMessage` for the envelope and `validateResponseData` for the success payload, selected by the pending request's type. Error payloads are covered by `validateProtocolError` inside `validateResponseMessage`.
- Requests: `validateRequestMessage`. A validation failure is answered with the exact protocol error (`UNSUPPORTED_PROTOCOL_VERSION`, `UNKNOWN_MESSAGE_TYPE`, `INVALID_MESSAGE`, `INVALID_PAYLOAD`), provided the raw `requestId` is a non-empty string; otherwise the message is ignored because no correlated response is possible.
- Events: `validateEventMessage`. Invalid and unknown events are ignored.

Exceptions are converted to `ProtocolError` before crossing the transport boundary (§8.2):

| Failure | Mapped error |
|---|---|
| Channel `send` rejection classified as `context-unavailable` (for example "Receiving end does not exist") | `TRANSPORT_ERROR`, retryable, `details.failureKind: "context-unavailable"` |
| Channel `send` rejection classified as `response-channel-closed` ("The message port closed before a response was received", Chrome "The message channel closed before a response was received", Firefox "Message manager disconnected") | `TRANSPORT_ERROR`, retryable, `details.failureKind: "response-channel-closed"`: delivery may have reached the receiver, but the response was lost |
| Channel `send` rejection classified as `context-invalidated` ("Extension context invalidated") | `TRANSPORT_ERROR`, **not retryable**: the sending context is destroyed, `details.failureKind: "context-invalidated"` |
| Any other channel `send` rejection (`unknown` classification) | `TRANSPORT_ERROR`, **not retryable**: an unclassified failure is not evidence of a transient condition, `details.failureKind: "unknown"` |
| Channel resolves without a response object, or with a mismatched `requestId` | `TRANSPORT_ERROR` (not a delivery failure; no `failureKind`) |
| Timeout | `REQUEST_TIMEOUT` |
| Abort or `destroy()` during a pending request | `REQUEST_CANCELLED` |
| Handler throws a `ProtocolError` | Passed through unchanged |
| Handler throws anything else | `INTERNAL_ERROR` with a generic message; internal details are not transmitted |

## 6. Delivery Recovery

Recovery terminology, scoped to this architecture:

- **Message delivery recovery** — retrying a request whose delivery attempt failed. Implemented as a policy layer on top of the transport (§6.1).
- **Connection recovery** — not applicable: the transport uses stateless one-shot `runtime.sendMessage` (§2). There is no persistent connection to re-establish; every request re-enters the runtime messaging API, and Chrome wakes a suspended service worker when a message arrives. "Reconnection" therefore means restoring the ability to exchange messages, not restoring a channel.
- **Operation state recovery** — restoring the state of long-running operations after a background restart. Requires the operation persistence layer (`docs/protocol.md` §11) and remains deferred.

### 6.1. delivery-recovery.ts

`createDeliveryRecovery(policy, dependencies?)` (`delivery-recovery.ts`) returns a `DeliveryRecoveryController`:

- `run(attempt, options)` — runs `attempt(timeoutMs)` and retries it while the failure is a retryable delivery failure, the time budget allows a further attempt, and the run is not cancelled.
- `cancelAll()` — aborts all in-flight runs; they reject with `REQUEST_CANCELLED`.

The transport core stays policy-free: recovery is a separate layer that callers opt into; `Transport` itself never retries.

Retry contract:

- **Retried**: `TRANSPORT_ERROR` with `retryable: true` — delivery failures classified as `context-unavailable` or `response-channel-closed`.
- **Never retried**: non-retryable `TRANSPORT_ERROR` (including the `unknown` classification), `REQUEST_TIMEOUT`, `REQUEST_CANCELLED`, and all domain errors.
- A retryable delivery error does **not** prove that the previous attempt did not execute: the receiver may have completed the operation and died before responding — the closed response channel is exactly this symptom. Automatic retry is therefore only safe for requests with retry-safe semantics; the ContentController restricts it with a request-type allowlist (`content.md` §3). Side-effectful operations require an idempotency key and receiver-side deduplication, which are deferred.

Deadline and timing:

- The caller's `timeoutMs` (or the per-type default chosen by the caller) is the budget for the whole logical request, including backoff waits; each attempt receives the remaining budget as its own `timeoutMs`. Elapsed time uses the monotonic `performance.now()` clock so system clock adjustments do not change the budget. If the budget cannot fit the next backoff wait, the last error is surfaced. An already exhausted budget, including one exhausted while a throttled backoff timer waits to resume, rejects with `REQUEST_TIMEOUT` before another attempt starts.
- Because `REQUEST_TIMEOUT` is never retried, an attempt that consumes its whole budget ends the logical request immediately.
- Delays between attempts grow exponentially from `initialDelayMs`, capped at `maxDelayMs`, and are reduced by up to `jitterRatio`; `maxAttempts` bounds the total number of attempts.
- Cancellation (`AbortSignal` passed to `run`, or `cancelAll()`) is checked before every attempt and during backoff waits; cancellation overrides the last failure and clears the built-in backoff timer. An in-flight attempt that completes after cancellation is discarded and the run rejects with `REQUEST_CANCELLED`.
- Cancellation does not interrupt an in-flight attempt: the attempt promise is opaque to the recovery layer and settles on its own — via its timeout, its channel failure, or `destroy()` of the underlying transport. In the `ContentController` flow, `destroy()` combines `cancelAll()` with `transport.destroy()`, so pending attempts settle immediately. A run only remains unsettled when the attempt itself never settles, which requires the caller to have opted out of timeouts (`timeoutMs: null`) on a channel that never settles — the same semantics as a plain `transport.send` without recovery.
- Each attempt is an independent request with its own `requestId`; a late response from an earlier attempt is ignored by the transport's settle-once correlation.

## 7. Cleanup

- `destroy()` is idempotent and safe to call at any point.
- Every settlement path (response, error, timeout, abort, destroy) clears the pending entry, the timeout timer, and the abort listener before settling the promise; a request cannot be settled twice.
- `send` and `publish` after `destroy()` reject with `TRANSPORT_ERROR`; `onRequest` and `onEvent` after `destroy()` throw.

## 8. Chrome and Firefox Notes

- The transport must be created, and its channel listener registered, synchronously during background context initialization (compatibility.md §4.1).
- Each build target uses its own messaging adapter (`chrome` / `firefox`) behind the shared `MessagingAdapter` interface; application code only ever sees the `TransportChannel`.
- Adapter channels accept an optional `isTrustedSender` predicate that filters incoming messages by the browser-provided sender before they reach the transport. Private channels (for example, the engine host bridge in the offscreen document, see `bergamot.md` §15.5) use it to accept only known senders. Per-request authorization is a separate, router-level concern: the transport sender policy (`§3`) decides which senders may invoke which request types.
- The adapters cover platform messaging and delivery-failure classification. The remaining browser-adapter responsibilities from compatibility.md §4.3 (EngineHost context discovery, Offscreen Document management, reinitialization) are implemented by the engine host adapters (`src/background/engine/`, see `bergamot.md` §15); `MessagingAdapter` remains the extension point for the platform messaging half.

## 9. Tab and Frame Routing (Background → Content Scripts)

Implementation: `src/shared/transport/tab-routing.ts`.

Content scripts never receive `runtime.sendMessage` broadcasts (§1), so Background → Content Script delivery goes through `tabs.sendMessage`. The routing layer addresses a message to a tab and frame while reusing the transport core for everything else (envelope creation, correlation, validation, timeouts, cancellation, cleanup). The transport core itself stays addressing-agnostic.

`MessageTarget = { tabId, frameId? }` identifies a **browsing context**, not a document: the browser keeps `frameId` stable across navigations while the document changes. Document-level identity (`documentId`) is not addressed by this layer — see the `documentId` note in §3.

- `createTabChannel(target, options?)` — a send-only `TransportChannel` over `browser.tabs.sendMessage`. `frameId` is always sent explicitly and defaults to the top frame (`0`): the browser default without `frameId` delivers to **all** frames of the tab, which an addressed channel must never do. Delivery failures are classified with the same per-browser tables as runtime messaging (`channels/delivery-failures.ts`); a confirmed missing tab falls to non-retryable `unknown` (see the delivery semantics below). The channel has no receiving half: background contexts cannot receive `tabs.sendMessage` messages, and responses arrive through the send promise.
- `createTabTransport(target, options?)` — composes the channel with `createTransport` and returns an `OutboundTransport` (`Pick<Transport, 'send' | 'publish' | 'destroy'>`). The receiving members (`onRequest`, `onEvent`) are absent at the type level, and no sender policy is accepted because the channel never receives requests.
- `TabsMessageSender` — the injected delivery function `(tabId, message, options) => Promise<unknown>`. Production wiring calls `browser.tabs.sendMessage`; tests inject a stub instead of relying on a fake-browser implementation of `tabs.sendMessage`.

Target and payload consistency: addressable payloads carry their own tab/frame fields (`translation.start`, `translation.restore`, `translation.progress` — `protocol.md` §6.1, §7.1). `send` and `publish` fail fast (a synchronous `Error`, not a protocol error) when a payload carrying a `tabId` disagrees with the channel target; payloads without addressing fields pass through unchanged. Moving the address out of payloads to the transport level is a future protocol revision, not part of this layer.

Lifecycle and delivery semantics:

- The transport core provides request-response correlation, per-type default timeouts (`translation.restore` — 30 s), `AbortSignal` cancellation, best-effort `publish` (delivery failures suppressed, §3), and `destroy()` (pending requests rejected with `REQUEST_CANCELLED`).
- The owner destroys the transport when the target is gone (translation finished, tab closed). There is no tab registry and no `tabs.onRemoved` observation; a stale target surfaces as `TRANSPORT_ERROR` on the next send — retryable `context-unavailable` while the tab exists without a receiver, non-retryable `unknown` once the browser reports the missing tab.
- Delivery reaches only the content script of the addressed tab and frame. The content script must already exist there: `tabs.sendMessage` does not inject scripts, and frame coverage depends on the manifest (`all_frames`) and host permissions (`compatibility.md` §6.3). Content script injection is not part of this layer.
- A missing receiver on an existing target ("Receiving end does not exist") maps to retryable `context-unavailable`; whether a retry can help is a caller decision via the delivery recovery allowlist (§6.1). A confirmed missing tab maps to non-retryable `unknown` in both browsers: redelivery to the same `tabId` cannot recover a closed tab, and this keeps Chrome and Firefox symmetric. Real-browser wordings for the remaining failure modes (missing frame, tab closed mid-delivery) should be verified before the routing layer gets its first consumer.

## 10. Test Coverage

Covered in `src/shared/transport/` and `src/shared/messaging/schemas.test.ts`:

- Request-response correlation, including out-of-order concurrent responses and a large batch of concurrent requests with deterministically reordered responses, unique `requestId`s, stale duplicate responses after completion, and a follow-up request confirming state cleanup.
- Unknown-`requestId` and duplicate responses are ignored (settle-once).
- Timeout, late responses after timeout, default per-type timeouts, no default timeout for `model.download`.
- Cancellation via `AbortSignal`: after send, before send, shared signal, after completion (the request stays resolved, the abort listener is removed, and aborting produces no side effects).
- A late progress event after cancellation: an independent `onEvent` subscription survives request cancellation and keeps receiving events; the cancelled request is not affected by subsequent publishes.
- Delivery failure and response-less resolution mapped to `TRANSPORT_ERROR`.
- Boundary validation: exact protocol error codes, silence rules, unknown contract types.
- Sender normalization from the raw `runtime.MessageSender` shape (top-level `id`, nested `tab.id`) and the internal-sender guard (origin authoritative, URL fallback, opaque origin rejection).
- Sender policy: fail-closed denial for types without an entry or with a rejecting predicate, silence instead of an error response, allowed requests carrying the sender into the handler context, events and responses unaffected, and a full per-type allow/deny matrix for the background policy (`sender-policy.test.ts`).
- Only the context with a matching handler answers a request (multi-context bus regression).
- Handler error propagation: `ProtocolError` unchanged, unexpected errors as `INTERNAL_ERROR` without leaking messages.
- Event delivery, unsubscription, suppression of delivery failures, invalid/unknown events ignored.
- `destroy()` semantics: pending rejection, idempotency, post-destroy behavior.
- Delivery-failure classification: Chrome and Firefox classifier normalization, fragment matching, string and non-`Error` causes, `unknown` fallback.
- Adapter channel: respond-once guard, response-channel claiming rules, unanswered messages not claiming the channel, synchronous listener failures, `TransportDeliveryError` wrapping.
- Adapter selection: per build target, unsupported target rejected.
- Runtime channel roundtrip and event delivery against the WXT test fake.
- Retryable mapping and `details.failureKind` of `context-unavailable` / `response-channel-closed` / `context-invalidated` / `unknown` delivery failures.
- Delivery recovery (`delivery-recovery.test.ts`): retry until success, attempt exhaustion, non-retryable errors (including `REQUEST_TIMEOUT` and domain errors) never retried, per-attempt remaining budget, expired budgets and backoff overruns preventing further attempts, system clock adjustments preserving the elapsed-time budget, cancellation via signal and `cancelAll()` with backoff timer cleanup, exponential backoff with jitter bounds, policy validation.
- Tab routing (`tab-routing.test.ts`, `tab-routing.integration.test.ts`): send arguments and the top-frame default, target validation, the injected sender, delivery-failure classification through `TransportDeliveryError` (missing tab non-retryable, missing receiver retryable); the `OutboundTransport` lifecycle (typed roundtrip, per-type default timeout, abort-signal cancellation, `destroy()` semantics, best-effort publish); target/payload consistency (mismatched `tabId`/`frameId` rejected synchronously, addressless payloads untouched); and a roundtrip into a second transport over a simulated `tabs.sendMessage` bridge covering tab isolation, frame isolation within a tab, the missing-receiver error mapping, and the content side observing a background sender without target tab metadata.
- Delivery-failure classifier extraction (`channels/delivery-failures.test.ts`): shared per-browser tables, the missing-tab wording falling back to `unknown` symmetrically in both browsers, and unsupported build targets rejected at classifier creation.

Content-side recovery and idempotent controller `start()` are covered in the controller test suites (`content.md`, `background.md`).

Deferred to later layers (from `docs/protocol.md` §15): Worker termination during an active request (EngineHost channel), operation status reconciliation after a background restart (operation persistence layer).

### 9.4. Document targeting

`MessageTarget` and the tab-send adapter optionally carry `documentId` in addition to `tabId`/`frameId`. The browser integration selects document addressing only where supported (compatibility.md §13); document id remains routing metadata, not an authorization field supplied by the page. Payload/channel frame consistency validation still applies. All document commands continue through `createTabTransport`; no application module calls browser messaging directly.

Document addressing is preserved through both tab-transport and channel target validation; `documentId`, when present, must be a non-empty string. Frame/document targets are not reduced to frame-only addressing during validation.
