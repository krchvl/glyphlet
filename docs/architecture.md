# Architecture

## 1. Overview

Glyphlet is a browser extension for translating webpages and typed or pasted popup text locally using the Bergamot translation engine. Selected-text translation remains a planned interaction; its entry point is not implemented.

The architecture separates browser integration, webpage processing, translation orchestration, model management, and translation execution. This separation keeps browser-specific APIs isolated and allows the translation engine to operate independently from the user interface and webpage DOM.

The system is organized into five logical layers:

1. **UI Layer** — popup with text translation, current-page controls and settings.
2. **Content Layer** — webpage analysis, text segmentation, DOM updates, and restoration.
3. **Background Layer** — message routing, application services, settings, and request coordination.
4. **Engine Layer** — translation orchestration, language routing, model management, and engine lifecycle.
5. **Runtime Layer** — Bergamot WebAssembly runtime, Web Worker, and translation models.

The architecture follows these principles:

- **Local-first processing:** translation is performed locally without sending webpage content to external translation services.
- **Separation of concerns:** browser integration, DOM processing, model management, and translation execution have distinct responsibilities.
- **Explicit communication:** components communicate through defined message contracts rather than direct cross-context dependencies.
- **Recoverability:** browser contexts and workers may be terminated or recreated; application state must be recoverable.
- **Controlled DOM modification:** original page content should remain recoverable, and page changes made by the website must not be overwritten during restoration.
- **Incremental processing:** large webpages should be translated in manageable batches rather than as a single operation.

## 2. Logical Architecture

### 2.1. UI Layer

Responsible for user interaction and presentation.

Main components:

- **Popup** — starts and stops translation, displays the current page translation status, and provides access to translation settings.
- **Popup menu sections** — manage language preferences, themes, installed resources, dictionaries, and privacy settings within the popup.
- **Current-page screen** — provides page language selection, translation, cancellation, restoration, and site preferences; a compact popup island reopens it above the text translator.

There is no separate options entrypoint or injected page-control UI. Selected-text controls are future scope.

The UI layer does not interact with Bergamot or manipulate webpage content directly. It sends requests through the extension messaging layer.

### 2.2. Content Layer

Responsible for interacting with the active webpage.

Main components:

- **PageTranslator** — coordinates page translation, language detection requests, and translation state. Implemented as the PageTranslationController (content.md §9); automatic language detection is deferred, so `translate()` takes the explicit language pair.
- **Segmenter** — identifies translatable text and divides it into independent segments.
- **Scheduler** — prioritizes visible content and manages translation batches.
- **Renderer** — applies translated content to the DOM and tracks modifications for restoration.
- **OutputCache** — prevents repeated translation of recently processed content.

The Content Layer owns all webpage DOM operations. It does not download models, initialize WASM, or manage the translation engine. The element picker reads the stored interface-language preference locally, and content-side status messages carry message descriptors rather than rendered copy, so no content script decides the user's interface language (`i18n.md` §5, §6).

### 2.3. Background Layer

Responsible for coordinating extension components and providing application-level services.

Main components:

- **BackgroundController** — manages the background extension lifecycle and initializes required services.
- **MessageRouter** — validates and routes messages between extension contexts.
- **TranslationService** — coordinates translation requests and connects content-side operations with the engine layer.
- **SettingsService** — manages extension configuration and user preferences.
- **DictionaryService** — provides dictionary data and terminology lookup operations.

The Background Layer acts as the central communication point between the Content Layer, UI Layer, and Engine Layer.

It must not rely on in-memory state surviving indefinitely because the Manifest V3 background service worker can be suspended and restarted by the browser.

### 2.4. Engine Layer

Responsible for managing translation execution and the resources required by Bergamot.

Main components:

- **EngineHost** — coordinates the translation runtime, worker lifecycle, and engine operations.
- **EngineWorkerClient** — provides communication with the Web Worker and manages pending requests.
- **BergamotEngine** — encapsulates Bergamot-specific initialization and translation operations.
- **ModelManager** — manages model availability, downloading, installation, deletion, and loading requirements.
- **ModelStore** — provides persistent storage for downloaded model files and their metadata.
- **Catalog** — provides available models, language pairs, versions, and integrity metadata.
- **RoutePlanner** — determines how a source language can be translated into a target language using available direct or pivot routes.

These components should have clearly separated responsibilities. For example, RoutePlanner determines which translation route is required, ModelManager ensures that its models are available, and EngineHost coordinates execution.

### 2.5. Runtime Layer

Contains the actual translation runtime:

- Bergamot WebAssembly module.
- Web Worker.
- Translation models.
- Runtime memory and translation resources.

The Runtime Layer does not depend on the UI or webpage DOM.

## 3. Extension Entrypoints

The extension uses WXT entrypoints to integrate with browser extension APIs.

The main entrypoints are:

### 3.1. Background Entrypoint

Responsible for:

- Initializing BackgroundController.
- Registering extension message listeners.
- Managing browser-specific background behavior.
- Coordinating EngineHost access.
- Handling extension events, page navigation, and automatic popup offers.

The background context is the primary coordinator, but it must be treated as a potentially short-lived execution environment.

### 3.2. Content Entrypoint

Responsible for:

- Initializing the Content Layer on the target webpage.
- Registering page-level message handlers.
- Creating and managing PageTranslator.
- Observing webpage changes.
- Handling translation and restoration commands.

The nonvisual top-frame runtime is injected on eligible HTTP/HTTPS navigations under the required host permissions. Automatic offers and configured site translation do not require a new click on every page. Active translation discovers accessible child documents under the same host access; see `compatibility.md`.

### 3.3. Popup Entrypoint

Responsible for:

- Translating typed text directly (`translation.text.start`/`cancel`, debounced, single-flight).
- Providing quick access to language settings.
- Displaying relevant errors and model availability information.
- Keeping page actions in the popup page screen and page state in the content controller.
- Resolving the interface language from the stored preference (defaulting to the browser UI language) and providing the translator to every surface; changing the preference re-renders the popup in place (`docs/i18n.md`).

### 3.4. Settings Surface

Settings, Dictionary, Excluded elements, Models, Privacy, About, and Help are sections inside the popup entrypoint, implemented in `src/widgets/popup-sections/`. There is no standalone options page. The Models section manages installed and downloading pairs; translation requests initiate required resource downloads.

### 3.5. Engine Host Entrypoint

EngineHost runs in a browser-specific execution context.

The implemented arrangement is:

- **Chrome:** an Offscreen Document (`public/offscreen.html` loading the unlisted script `src/entrypoints/offscreen.ts`) hosts EngineHost and the Web Worker. The page and its scripts stay on the extension origin in both development and production, so the workers it creates are same-origin. It is created lazily by the browser adapter (`src/background/engine/offscreen-engine-host-adapter.ts`) on the first `engine.initialize` and closed after a confirmed dispose response. Lifecycle contracts are documented in `bergamot.md` §15.
- **Firefox:** EngineHost runs in the background extension context (`src/background/engine/in-process-engine-host-adapter.ts`), subject to the browser's supported APIs and lifecycle behavior.

This difference is isolated behind the browser adapter (`src/background/engine/engine-host-adapter.ts`); no browser conditionals appear in the engine implementation.

## 4. Runtime and Context Architecture

### 4.1. Chrome

Chrome Manifest V3 uses an extension service worker as its background context. The service worker can be suspended when the browser decides that it is no longer needed.

To avoid placing the WASM runtime directly inside this short-lived context, Glyphlet uses an Offscreen Document as the EngineHost execution environment.

The Offscreen Document:

- Hosts EngineHost.
- Creates and manages the Bergamot Web Worker.
- Initializes the WebAssembly runtime.
- Coordinates model loading and translation execution.

The background service worker communicates with the Offscreen Document through extension messaging.

The Offscreen Document has a lifecycle separate from the service worker, but it must not be treated as permanently available. It can also be closed or recreated. EngineHost initialization and recovery must therefore be idempotent.

### 4.2. Firefox

Firefox uses a different extension background execution model and may allow EngineHost to run directly in the background context.

The implementation should avoid assuming that Chrome Offscreen APIs are available.

Browser-specific behavior should be encapsulated in adapters responsible for:

- Creating or locating the EngineHost context.
- Sending and receiving messages.
- Managing context availability.
- Handling context termination and recovery.

### 4.3. Web Worker

The Web Worker isolates the Bergamot runtime from the main extension execution context.

Its responsibilities include:

- Initializing the WASM module.
- Loading translation models into the runtime.
- Executing translation requests.
- Releasing model resources.
- Reporting runtime status and errors.

The worker should not access browser extension APIs directly. Model retrieval and persistent storage are handled outside the worker.

### 4.4. Runtime Recovery

The architecture must account for unexpected termination of:

- The background service worker.
- The Offscreen Document.
- The Web Worker.

Recovery should follow these principles:

1. Detect that the required context or worker is unavailable.
2. Recreate or reconnect to the required execution context.
3. Reinitialize runtime state when necessary.
4. Restore the required model route.
5. Retry only operations that are safe to retry.
6. Return a structured error when recovery fails.

In-memory state must not be the only source of truth for installed models, settings, or completed operations.

Pending requests should have operation identifiers and explicit completion or failure states. A request interrupted by context termination must not be assumed to have completed successfully.

## 5. Component Communication

### 5.1. Communication Principles

Communication between extension contexts must use explicit message contracts.

Messages should contain:

- A message type.
- A request or operation identifier.
- A typed payload.
- A structured response or error.

The protocol should support request-response operations as well as asynchronous progress notifications.

Messages must be validated at context boundaries. Components should not depend on internal implementation details of other layers.

### 5.2. Main Communication Flow

The primary translation flow is:

```text
Popup / Menu sections
      |
      v
Background Message Router
      |
      v
Background Services
      |
      v
EngineHost
      |
      v
Web Worker
      |
      v
Bergamot WASM
```

For webpage translation:

```text
PageTranslator
      |
      v
Content Script Messaging
      |
      v
Background Message Router
      |
      v
TranslationService
      |
      v
EngineHost
      |
      v
Web Worker
      |
      v
Bergamot WASM
```

The translation result follows the reverse communication path and is applied to the DOM by PageTranslator through Renderer.

Progress notifications should also be routed back to the initiating context.

### 5.3. Message Categories

The protocol should define separate categories for:

- Translation requests and responses.
- Page translation commands.
- Selection translation.
- Model management.
- Model download progress.
- Engine status.
- Settings operations.
- Dictionary operations.
- Cancellation and restoration.
- Runtime errors.

The exact TypeScript message definitions belong in a dedicated protocol module. They should not be duplicated across entrypoints.

### 5.4. Request Lifecycle

Each asynchronous operation should have a unique identifier.

The system should distinguish between:

- Accepted.
- Running.
- Completed.
- Failed.
- Cancelled.

Progress events should reference the original operation identifier.

This is particularly important for model downloads and long-running page translations, where the UI may be closed or the background context may be restarted.

## 6. Translation Lifecycle

### 6.1. Webpage Translation

The general translation flow is:

1. The user requests translation through the popup current-page screen.
2. The Background Layer sends a translation command to the Content Layer.
3. PageTranslator checks the current page state.
4. The Segmenter identifies translatable content.
5. The language detection process determines the source language of relevant content.
6. PageTranslator requests translation through the content-to-background messaging protocol.
7. MessageRouter forwards the request to TranslationService.
8. TranslationService requests a suitable route from RoutePlanner.
9. ModelManager ensures the required models are available.
10. EngineHost prepares the runtime and executes the translation request.
11. The result is returned to the Content Layer.
12. Renderer applies the translation while recording the original DOM state.

Large pages should be processed incrementally using Scheduler.

Translation should prioritize visible content while allowing the remaining content to be processed in the background.

### 6.2. Selection Translation

Selection translation follows a similar flow but processes only the selected text.

The expected sequence is:

1. The user selects text.
2. The Content Layer captures the selected text and its DOM Range.
3. The extension displays a translation action.
4. After the user activates it, the Content Layer sends the request through the background messaging protocol.
5. TranslationService coordinates the translation.
6. The result is displayed in an in-page popover.

The original Range should be cloned before asynchronous operations begin. The current selection may change while language detection or translation is running.

Before displaying the result, the Content Layer should verify that the captured context is still valid.

### 6.3. Translation State Management

Page translation must use an explicit state model rather than relying on a single boolean flag.

Suggested states:

- `idle` — no translation operation is active.
- `detecting` — language detection is in progress.
- `translating` — translation is being performed.
- `translated` — all eligible content has been processed successfully.
- `partially_translated` — some content was translated, but one or more operations failed or were skipped.
- `restoring` — original content is being restored.
- `error` — the operation failed before a usable result was produced.

State transitions should be controlled by PageTranslator.

A partially translated page must not be treated as fully translated. The system should preserve information about failed or skipped segments so that a retry can process them without unnecessarily retranslating successful segments.

Cancellation and restoration must also have explicit semantics. Cancelling an operation should prevent its late asynchronous results from modifying the page.

### 6.4. Stale Result Protection

Asynchronous translation results may arrive after the page has changed.

The Content Layer should use operation generations or equivalent cancellation tokens to invalidate outdated work.

Before applying a result, it should verify:

- The page translation operation is still active.
- The result belongs to the current operation generation.
- The target DOM node is still connected.
- The original text has not changed unexpectedly.
- The relevant language route is still valid.

A stale result must be discarded rather than applied to outdated content.

## 7. Webpage Processing and DOM Management

### 7.1. Segmentation

Segmenter is responsible for identifying translatable webpage content.

It should:

- Exclude non-translatable elements such as scripts, styles, and code blocks.
- Preserve the original DOM structure where possible.
- Group compatible text segments.
- Identify readable attributes when supported.
- Avoid processing extension-generated translation content.
- Preserve enough metadata to restore the original page.

Segmentation should be independent from the translation engine.

### 7.2. Rendering and Restoration

Renderer is responsible for applying translations and restoring the original content.

The renderer should maintain a reversible record of every modification it makes.

The record may include:

- Original text values.
- Original attributes.
- Original child nodes.
- Reused DOM elements.
- Translation wrappers.
- Changes to language and direction attributes.

Restoration must be conflict-aware.

If the webpage modifies a node after Glyphlet has translated it, restoration should not blindly overwrite the newer page content. The renderer should compare the current DOM state with the state it originally wrote and restore only when the extension still owns that modification.

The same principle applies to attributes, labels, text nodes, and form values.

The restoration mechanism should distinguish between:

- Extension-generated changes.
- Changes made by the website.
- Changes made by the user.

Where ownership cannot be established reliably, preserving the current page state is preferable to destructive restoration.

### 7.3. HTML Fragment Security

Translation output must be treated as untrusted input because it is derived from webpage content.

The renderer must not insert arbitrary translated HTML into the live DOM without validation.

The implementation should use a restrictive allowlist of permitted elements and attributes.

It should reject or remove:

- Script-capable elements.
- Embedded documents and active content.
- Event handler attributes.
- Dangerous URL schemes.
- Unsafe URL-bearing attributes.
- Unnecessary resource-loading elements.
- Unsupported SVG or other active markup.

Parsing through an inert DOM document is useful, but it is not a substitute for sanitization.

The exact sanitizer implementation and its security trade-offs should be documented separately.

### 7.4. Dynamic Content

Webpages frequently modify their DOM after the initial load.

MutationObserver should detect relevant changes and allow PageTranslator to process new or updated content.

The implementation should:

- Avoid observing and retranslating its own output.
- Invalidate outdated translation records.
- Prevent overlapping translation operations from applying results out of order.
- Avoid unnecessary full-page rescans.
- Reuse existing translation results where safe.

Mutation processing should be coordinated with the translation state machine.

### 7.5. Frames and Document Scope

The architecture must define how translation behaves across the main document and embedded frames.

The Content Layer should treat each accessible document as an independent translation scope.

Potential responsibilities include:

- Detecting accessible frames.
- Injecting or initializing content scripts where permitted.
- Tracking translation state per frame.
- Aggregating frame-level status for the main page.
- Handling frames that cannot be accessed due to browser security restrictions.

Cross-origin frames must not be assumed to be accessible through direct DOM access.

Accessible iframe documents participate in one background-owned tab translation session. Each owns its local DOM controller; frame-level failures do not prevent other documents from translating. The frame coordinator handles discovery, command generations, lifecycle and aggregation; TranslationService retains translation/model/overlay logic and the EngineHost/Worker boundary is unchanged (page-translation.md §17).

## 8. Language Detection and Routing

### 8.1. Language Detection

Language detection determines the source language of webpage content or selected text.

It should be treated separately from translation execution.

The system should distinguish between:

- The browser's preferred language.
- The user's configured target language.
- The detected source language.
- Languages supported by installed or downloadable models.

Browser language detection may be used as an input, but it should not be assumed to provide reliable results for every text fragment.

### 8.2. Route Planning

RoutePlanner determines how a source language can be translated into a target language.

It should support:

- Direct translation routes.
- Pivot translation routes where direct models are unavailable.
- Model availability checks.
- Route validation.
- Recalculation after model installation or removal.

The route planner must not download or load models itself.

### 8.3. Missing Models

When a required route is unavailable, the system should provide a clear distinction between:

- No supported route exists.
- A route exists, but required models are not installed.
- A model download is in progress.
- A model is installed but not loaded into the runtime.
- The engine is unavailable or unsupported.

ModelManager is responsible for making required models available. EngineHost is responsible for loading and executing them.

The UI should receive enough information to explain why translation cannot proceed.

### 8.4. Route State Refresh

Route availability may change after model installation, deletion, or catalog updates.

Cached route information must therefore be invalidated or refreshed when relevant model state changes.

The Content Layer must not indefinitely rely on an outdated route availability result.

## 9. Engine and Model Management

### 9.1. EngineHost

EngineHost coordinates the runtime and provides a stable interface for translation operations.

Its responsibilities include:

- Initializing the Web Worker.
- Initializing Bergamot WASM.
- Managing loaded translation routes.
- Serializing operations when required by the runtime.
- Forwarding translation requests.
- Tracking pending operations.
- Handling worker failures.
- Reinitializing the runtime when necessary.
- Reporting engine status and resource usage.

EngineHost should hide runtime-specific implementation details from TranslationService.

In Chrome, the host the offscreen document exposes may be an EngineHostPool over up to two EngineHost instances, which keeps the same interface and dispatches whole translation requests to the least busy worker (`bergamot.md` §15.8). TranslationService, the message protocol, and the browser adapters are unaware of it; Firefox runs a single instance.

### 9.2. ModelManager

ModelManager manages model availability and lifecycle.

Its responsibilities include:

- Retrieving model metadata from Catalog.
- Checking installed models.
- Downloading missing models.
- Validating model integrity.
- Tracking download progress.
- Handling cancellation and failures.
- Managing model deletion.
- Coordinating model loading requirements with EngineHost.

ModelManager should not perform translation itself.

### 9.3. ModelStore

ModelStore provides persistent storage for model files and related metadata.

The storage implementation should support:

- Large binary files.
- Model metadata and version information.
- Integrity verification.
- Installed model tracking.
- Safe deletion.
- Recovery after interrupted operations.

Cache Storage is a candidate for storing large model files, while browser extension storage can hold smaller settings and metadata. The final storage strategy should account for browser-specific limitations and persistence guarantees.

### 9.4. Model Downloads

Model downloads should support:

- Progress reporting.
- Cancellation.
- Integrity validation.
- Recovery from interrupted operations where feasible.
- Duplicate download prevention.
- Insufficient storage handling.

Resumable downloads are desirable but should not be assumed to work automatically. The implementation must verify server support for byte ranges and validate the integrity of reconstructed files.

A partially downloaded model must never be marked as installed.

### 9.5. Memory Management

Translation models can consume substantial memory.

The engine should:

- Limit the number of simultaneously loaded models.
- Release models that are no longer needed.
- Avoid unnecessary model reloads.
- Track loaded routes.
- Handle memory pressure and runtime failures.

The maximum number of loaded models should be configurable or based on measured constraints rather than copied from another implementation without validation.

## 10. Engine Operation Synchronization

Bergamot operations may involve synchronous WASM execution and shared runtime resources.

The Engine Layer must define which operations can safely run concurrently.

At minimum, the implementation should prevent unsafe concurrent operations involving:

- Translation execution.
- Model loading.
- Model unloading.
- Runtime shutdown.
- Worker reinitialization.

A serialized operation queue is a reasonable initial approach if the runtime does not support safe concurrent execution.

The queue should not unnecessarily block independent operations such as metadata queries or model downloads.

The synchronization mechanism should also account for operations initiated from different extension contexts.

A failed or interrupted operation must not leave the tracked engine state inconsistent with the actual worker state.

## 11. Data and Storage

The extension manages several categories of data:

| Data | Responsibility | Storage |
|---|---|---|
| User settings | Language preferences and extension configuration | Browser extension storage |
| Model files | Translation model binaries | Persistent binary storage |
| Model metadata | Versions, hashes, installation status | Browser extension storage or ModelStore metadata |
| Dictionaries | Built-in and user-defined terminology | Dedicated dictionary storage |
| Runtime state | Loaded routes and active operations | EngineHost memory |
| Page translation state | Current document processing state | Content Script memory |
| Translation cache | Recently processed translation output | In-memory cache |

Runtime state should be considered temporary.

Persistent data must be sufficient to reconstruct the required runtime state after a background context or worker is restarted.

Page-specific state should not be persisted unnecessarily across navigation.

## 12. Dictionaries

Dictionary functionality is provided by DictionaryService and is logically independent from Bergamot's model management.

The dictionary subsystem should support:

- Built-in dictionaries.
- User-defined terminology.
- Language-pair-specific entries.
- Dictionary lookup.
- Named user dictionaries bound to one language pair, holding word → translation entries.
- Import and export.
- Deterministic conflict resolution.

Dictionary processing should be integrated into the translation pipeline through an explicit interface.

Implemented as local IndexedDB state behind DictionaryService. Pair-specific terms retain their existing two-stage behavior, and the words of a user dictionary are ordinary pair rules that carry the dictionary's id. The snapshot fingerprint covers the active rule set for text and page cache invalidation. Import and export remain unimplemented.

Dictionary state lives in its own IndexedDB database, separate from the model database: a dictionary migration failure must not be able to prevent models from opening. The translation pipeline treats a dictionary-layer fault as "no active rules" rather than as a translation error.

The architecture should not assume that Bergamot provides native glossary functionality. If dictionary entries are applied before or after translation, that behavior must be defined separately and tested for correctness.

The exact dictionary schema, matching algorithm, and precedence rules belong in a dedicated dictionary architecture document.

## 13. Browser Compatibility

Browser-specific APIs should be isolated behind adapters.

The architecture must account for differences in:

- Background execution lifecycle.
- Offscreen Document support.
- Content script injection.
- Extension messaging.
- Persistent storage.
- Web Worker behavior.
- WASM capabilities.
- Permissions and host access.

The compatibility document should define supported browser versions, required permissions, and platform-specific constraints.

The architecture should avoid browser-specific conditions inside core translation, segmentation, rendering, and model-management logic whenever possible.

## 14. Architectural Constraints

The following constraints should guide implementation:

1. The translation engine must not depend on webpage DOM APIs.
2. Content scripts must not manage model downloads or WASM initialization.
3. UI components must communicate through the extension messaging layer.
4. Browser-specific behavior must be isolated behind adapters.
5. Translation operations must be protected against stale asynchronous results.
6. DOM restoration must not blindly overwrite changes made by the webpage or user.
7. Translation output must be sanitized before insertion into the live DOM.
8. Installed model state must be recoverable after runtime restarts.
9. Page translation must support partial failures and retries.
10. Engine operations must maintain consistent runtime state.
11. The system must distinguish between model availability, model loading, and translation readiness.
12. Frame translation support must be explicitly defined rather than assumed.

## 15. Architectural Decisions and Guarantees

The architecture establishes the following decisions:

- Bergamot runs in a Web Worker using WebAssembly.
- EngineHost manages the runtime independently from the UI and Content Layer.
- Chrome uses an Offscreen Document for EngineHost execution.
- Firefox-specific execution behavior is isolated behind browser adapters.
- Background services coordinate translation requests and model operations.
- Content scripts own webpage analysis and DOM modification.
- Renderer maintains reversible records of DOM changes.
- ModelStore separates persistent model storage from runtime model loading.
- RoutePlanner separates language route selection from model management.
- Translation state is explicitly tracked and supports partial completion.
- Asynchronous results are validated before being applied to the page.
- Interface copy lives in typed catalogs; the interface language follows the browser by default and can be overridden in Settings, and a content script reports a message descriptor instead of a rendered sentence.

These decisions describe architectural requirements, not claims that every mechanism is already implemented.

Each guarantee should be supported by tests, especially:

- Background and worker recovery.
- Duplicate request prevention.
- Model integrity validation.
- Route invalidation after model changes.
- Partial translation and retry behavior.
- Stale result rejection.
- DOM restoration after webpage mutations.
- HTML fragment sanitization.
- Frame-level translation failures.
- Locale resolution, catalog parity, and placeholder parity across shipped locales.

## 16. Implementation Boundaries

This document defines the high-level architecture and responsibility boundaries.

The following details should be specified in separate documents:

| Topic | Document |
|---|---|
| MVP scope and functional requirements | `requirements.md` |
| Background runtime and message routing | `background.md` |
| Content runtime and content messaging | `content.md` |
| Browser versions, permissions, and API limitations | `compatibility.md` |
| Message types and TypeScript contracts | `protocol.md` |
| Bergamot integration and runtime details | `bergamot.md` |
| Model catalog, routing, and storage | `models.md` |
| Segmentation, rendering, and restoration algorithms | `page-translation.md` |
| Dictionary schema and matching rules | `dictionaries.md` |
| Security decisions and sanitizer selection | `security.md` |
| Interface localization, catalogs, and locale resolution | `i18n.md` |
| Dependencies, licenses and model distribution | `license.md` |
| Significant technical trade-offs | `technical-risks.md` |

Implementation-specific details should not be fixed prematurely in this document. In particular, exact storage schemas, sanitizer libraries, synchronization primitives, and DOM restoration algorithms should be selected through focused technical decisions and validated against the target browsers.

## 17. Source Layout

The `src/` tree mirrors the logical layers. A file exists because it has a distinct responsibility, a dedicated lifecycle, or a browser/platform boundary; facets of one unit live in the same file.

```text
src/
  shared/
    engine-contracts.ts       Serializable messaging/engine contracts (dependency leaf)
    i18n/                     types.ts (locales, message shapes), catalogs/ (typed source and
                              translated catalogs), picker/ (content-script picker catalog),
                              resolve-locale.ts, browser-locale.ts, plural.ts, interpolate.ts,
                              create-translator.ts, translator.ts (popup translator factory),
                              context.ts / provider.tsx / react.ts (React surface and hooks),
                              protocol-messages.ts (descriptor keys allowed on the wire)
    messaging/                protocol.ts (envelope, errors), messages.ts (requests, events),
                              schemas/ (validation: common, requests, events, responses,
                              index barrel), index.ts (barrel)
    transport/                transport.ts (channel types, delivery errors, timeouts, core),
                              delivery-recovery.ts, sender.ts (browser sender identification),
                              tab-routing.ts (tab/frame addressing for background-to-content
                              delivery), channels/ (adapter, chrome, firefox, runtime,
                              delivery-failures), testing.ts (test memory bus; not in the barrel)
  content/
    content-controller.ts     Content script transport runtime (content.md)
    page-translation/         element-policy.ts (element classification tables:
                              inline allowlist, exclusions, transparent metadata,
                              block boundaries, marker attributes),
                              dom-discovery.ts (TreeWalker
                              traversal into flat token runs: language states,
                              structural conflicts, visibility),
                              segment-serializer.ts (whitespace normalization,
                              escaping, empty-pair cleanup, payload building),
                              segmenter.ts (oversized splitting, TranslationSegment),
                              segment-registry.ts (immutable segment versions),
                              renderer/ (sanitizer, structured validation,
                              build/commit split, span records, restoration),
                              controller/ (page-translation-controller.ts state
                              machine and result validation, translation-scheduler.ts,
                              mutation-handler.ts, output-cache.ts,
                              language-compatibility.ts, content-wiring.ts)
  background/
    background-controller.ts  Start/destroy lifecycle
    background-wiring.ts      Testable service composition extracted from the entrypoint
    message-router.ts         Request routing over the transport
    sender-policy.ts          Fail-closed per-request-type allowlist
    engine/                   engine-host-adapter.ts (browser choice + background host factory),
                              in-process/offscreen adapters, offscreen-document-session.ts,
                              register-engine-handlers.ts
    models/                   model-manager.ts, model-usage-coordinator.ts,
                              register-model-handlers.ts,
                              download/ (download-manager.ts, zstd/ decode worker family),
                              persistence/ (model-repository.ts, model-file-reader.ts)
    operations/               operation.repository.ts (records, transition graph, persistence)
    storage/                  model-database.ts (IndexedDB helpers + schema), storage-errors.ts
    translation/              translation-service.ts, register-translation-handlers.ts,
                              register-translation-restore-forwarder.ts
  engine/
    protocol.ts               Worker request types, config limits, worker error vocabulary
    schemas.ts                Worker request validation
    host/engine-host.ts       EngineHost lifecycle state machine
    host/engine-host-pool.ts  Optional pool of EngineHost instances (Chromium offscreen only)
    worker/                   engine-worker.ts, engine-runtime.ts, model-registry.ts,
                              translation-queue.ts, bergamot-module.ts,
                              bergamot-worker.ts (?worker entrypoint)
  models/
    catalog.ts                createModelCatalog factory
    catalog-schema.ts, types.ts, language.ts, route-planner.ts, canonical-json.ts, sha256.ts
  entrypoints/                WXT entrypoints: background.ts, content-runtime.ts (isolated
                              content runtime), spa-hook.ts (MAIN-world history hook, content.md §9),
                              offscreen/, popup/, engine-smoke/ (dev-only; excluded from
                              production builds)
```

Layout rules:

- Cross-directory imports use the `@/` alias; intra-directory imports are relative.
- The `@/shared/messaging` and `@/shared/transport` barrels are the primary import surface for their layers; deep imports are acceptable where a file needs one specific module.
- The only permitted import cycle is the type-only `protocol.ts` ⇄ `messages.ts` pair in `shared/messaging` (both edges are `import type` and erased at compile time); runtime (value) cycles are not allowed.
- Test-support modules (`testing.ts`) are never exported from production barrels.
- Worker entrypoints (`engine/worker/bergamot-worker.ts`, `background/models/download/zstd/zstd-decode-worker.ts`) are standalone files instantiated through `?worker` imports and stay separate from the testable implementations they wire.


### Popup page-control ownership (2026-12-16)

The popup is the only visible page-translation control. The document owns a nonvisual coordinator (`src/content/page-control/`) above the existing page controller: preparation, pending intent, resource waiting and cancellation survive popup closure. The background gates automatic action-popup opening, stores per-session origin suppression and forwards document-pinned commands. Engine, model and DOM ownership boundaries are unchanged. The UI never starts translation solely because an offer was displayed.

Per-site automatic translation (2026-12-16): the coordinator also owns the automatic start for a site the user previously translated. The preference is a per-origin pair in `storage.local` (`page:autoTranslateSites`), read at document initialization; the start still goes through the same coordinator intent, download polling and controller pipeline, and it is gated on the document's declared language matching the remembered source. No new execution context, message type family or engine surface is introduced: `setAutoTranslate` extends the existing popup control command, and `autoTranslate` extends `PageControlState`.
