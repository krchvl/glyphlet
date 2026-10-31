# Transport Layer

Implementation documentation for the browser transport abstraction required by `docs/protocol.md` §2.2. Protocol contracts, envelope structure, identifier semantics, timeouts policy, and error taxonomy are defined in `docs/protocol.md`; this document covers how the transport layer implements them.

Implementation: `src/shared/transport/`.

## 1. Scope and Boundary

The transport layer is responsible for delivery, validation at the transport boundary, request-response correlation, timeouts and cancellation, event fan-out, and cleanup.

The transport layer is **not** responsible for addressing. It does not choose a recipient: `runtime.sendMessage` is a broadcast medium that reaches every extension context except the sender. Addressing specific contexts, tabs, or frames (for example `tabs.sendMessage` for content scripts) belongs to the routing layer built on top of the transport.

Consequences of the broadcast model, and the rules that keep it deterministic:

- A context answers a request only if it has registered a handler for that request type. A known request type without a registered handler is answered with **silence** so that only the intended recipient responds.
- A request type outside `REQUEST_TYPES` is answered with `UNKNOWN_MESSAGE_TYPE`, as required by `docs/protocol.md` §12.1.
- If no context claims a request, the sending promise resolves without a response and the sender receives `TRANSPORT_ERROR` ("Received no response for the request."). This is faster feedback than a timeout and does not depend on any timeout value.
- Events are delivered to every context that has subscribed listeners. Content scripts do not receive `runtime.sendMessage` events; tab-targeted event delivery is part of the future routing layer.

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
- `onMessage` registers a listener `(message, respond) => boolean | void`. The listener returns `true` if and only if it has called or will call `respond`. The response is sent exactly once; later `respond` calls are ignored.

Adapters:

- `channels/chrome.ts` — `createChromeAdapter()` over the native `browser.runtime` messaging APIs in Chromium builds.
- `channels/firefox.ts` — `createFirefoxAdapter()` over the native `browser.runtime` messaging APIs in Firefox builds.
- `channels/runtime.ts` — `createRuntimeChannel()` selects the adapter for the WXT build target (`import.meta.env.BROWSER`). An unknown build target throws instead of silently falling back to another adapter.
- `channels/memory.ts` — `createMemoryBus()` / `createMemoryChannelPair()` for tests. Not exported from the module barrel.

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

`classifyDeliveryError` normalizes the cause (message text, lower case, collapsed whitespace) and matches characteristic fragments, not full strings. Unrecognized causes — including a closed message port, which does not prove that a context was destroyed — fall back to `unknown`. Classification never throws.

`createAdapterChannel(adapter)` builds the `TransportChannel` on top of an adapter and owns the shared response mechanics:

- Async responses use the callback contract (`return true` plus the `sendResponse` argument). Chrome's native `runtime.onMessage` does not resolve listener promises, and WXT's `browser` export is the native API, not the polyfill. Firefox natively supports promise-returning listeners, but the portable callback contract is used so both adapters share the same response mechanics; this contract is also what the WXT test fake (`fakeBrowser`) implements.
- `respond` fires exactly once; repeated calls are ignored.
- The channel returns `true` only for messages it will answer (listener returned `true` or already responded), so it never claims the response channel of other listeners in the same context.
- A listener that throws synchronously without having responded does not claim the response channel; the sender observes the missing response instead of a hanging request.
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

## 4. Timeouts

Defaults follow `docs/protocol.md` §10 and are initial implementation defaults, not protocol guarantees.

| Request type | Default timeout |
|---|---|
| `model.check` | 5 s |
| `engine.status` | 5 s |
| `model.operation.status` | 5 s |
| `engine.initialize` | 60 s |
| `translation.start` | 30 s |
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
| Channel `send` rejection classified as `context-unavailable` (for example "Receiving end does not exist") | `TRANSPORT_ERROR`, retryable by default |
| Channel `send` rejection classified as `context-invalidated` ("Extension context invalidated") | `TRANSPORT_ERROR`, **not retryable**: the sending context is destroyed |
| Any other channel `send` rejection (unknown classification, including "message port closed" — the receiver may simply not have answered) | `TRANSPORT_ERROR`, retryable by default |
| Channel resolves without a response object, or with a mismatched `requestId` | `TRANSPORT_ERROR` |
| Timeout | `REQUEST_TIMEOUT` |
| Abort or `destroy()` during a pending request | `REQUEST_CANCELLED` |
| Handler throws a `ProtocolError` | Passed through unchanged |
| Handler throws anything else | `INTERNAL_ERROR` with a generic message; internal details are not transmitted |

## 6. Cleanup

- `destroy()` is idempotent and safe to call at any point.
- Every settlement path (response, error, timeout, abort, destroy) clears the pending entry, the timeout timer, and the abort listener before settling the promise; a request cannot be settled twice.
- `send` and `publish` after `destroy()` reject with `TRANSPORT_ERROR`; `onRequest` and `onEvent` after `destroy()` throw.

## 7. Chrome and Firefox Notes

- The transport must be created, and its channel listener registered, synchronously during background context initialization (compatibility.md §4.1).
- Each build target uses its own messaging adapter (`chrome` / `firefox`) behind the shared `MessagingAdapter` interface; application code only ever sees the `TransportChannel`.
- The adapters cover platform messaging and delivery-failure classification. The remaining browser-adapter responsibilities from compatibility.md §4.3 (EngineHost context discovery, Offscreen Document management, reinitialization) are a separate future task; `MessagingAdapter` is the extension point for them.

## 8. Test Coverage

Covered in `src/shared/transport/` and `src/shared/messaging/schemas.test.ts`:

- Request-response correlation, including out-of-order concurrent responses.
- Unknown-`requestId` and duplicate responses are ignored (settle-once).
- Timeout, late responses after timeout, default per-type timeouts, no default timeout for `model.download`.
- Cancellation via `AbortSignal`: after send, before send, shared signal.
- Delivery failure and response-less resolution mapped to `TRANSPORT_ERROR`.
- Boundary validation: exact protocol error codes, silence rules, unknown contract types.
- Only the context with a matching handler answers a request (multi-context bus regression).
- Handler error propagation: `ProtocolError` unchanged, unexpected errors as `INTERNAL_ERROR` without leaking messages.
- Event delivery, unsubscription, suppression of delivery failures, invalid/unknown events ignored.
- `destroy()` semantics: pending rejection, idempotency, post-destroy behavior.
- Delivery-failure classification: Chrome and Firefox classifier normalization, fragment matching, string and non-`Error` causes, `unknown` fallback.
- Adapter channel: respond-once guard, response-channel claiming rules, unanswered messages not claiming the channel, synchronous listener failures, `TransportDeliveryError` wrapping.
- Adapter selection: per build target, unsupported target rejected.
- Retryable mapping of `context-unavailable` / `context-invalidated` / `unknown` delivery failures.
- Runtime channel roundtrip and event delivery against the WXT test fake.

Deferred to later layers (from `docs/protocol.md` §15): Worker termination during an active request (EngineHost channel), background restart recovery and operation status reconciliation (operation persistence layer), event routing to a specific tab and frame (routing layer).
