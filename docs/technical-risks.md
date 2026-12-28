# Technical Risk Register

## 1. Purpose

This document identifies technical risks that may affect Glyphlet's reliability, performance, browser compatibility, security, and maintainability.

It also tracks unresolved architectural questions, proposed mitigation strategies, and validation requirements.

Architecture decisions are documented in the corresponding technical specifications rather than in separate ADR files. This document references those specifications and focuses on the risks and assumptions that require attention.

## 2. Risk Assessment

Each risk is evaluated using two criteria:

**Likelihood**
- Low — unlikely under normal operating conditions.
- Medium — may occur under certain conditions or configurations.
- High — expected to occur regularly or difficult to avoid.

**Impact**
- Low — limited inconvenience or minor degradation.
- Medium — noticeable loss of functionality or performance.
- High — major feature failure, significant data loss, or serious reliability issue.
- Critical — security vulnerability, persistent data corruption, or failure of a core system component.

**Priority**
- High — requires mitigation or validation before a stable release.
- Medium — should be addressed during implementation or testing.
- Low — acceptable for the MVP, but should be monitored.

Risk assessments are qualitative and should be updated as implementation and testing provide more evidence.

## 3. Risk Register

| ID | Risk | Likelihood | Impact | Priority | Status |
|---|---|---|---|---|---|
| R-01 | Browser runtime lifecycle differences | High | High | High | Open |
| R-02 | Bergamot WASM integration incompatibilities | Medium | High | High | Open |
| R-03 | High memory consumption during model loading and translation | High | High | High | Open; engine pool memory measured in Chromium |
| R-04 | Browser storage quota limitations | Medium | High | High | Open |
| R-05 | Interrupted model downloads | High | Medium | Medium | Accepted for MVP |
| R-06 | Model artifact integrity and provenance | Medium | High | High | Open |
| R-07 | Stale translation results caused by DOM mutations | High | Medium | High | Mitigation designed |
| R-08 | Incorrect restoration of original page content | Medium | High | High | Mitigation implemented |
| R-09 | Unsafe translated HTML and XSS vulnerabilities | Medium | Critical | High | Mitigation implemented |
| R-10 | Translation queue performance bottlenecks | Medium | Medium | Medium | Mitigated in Chromium: engine worker pool implemented and measured |
| R-11 | Unsupported or unavailable translation routes | Medium | High | High | Mitigation implemented; pivot and worker pool measured |
| R-12 | Incorrect text segmentation and language detection | Medium | Medium | Medium | Open |
| R-13 | Lost asynchronous operation events | Medium | High | High | Mitigation designed |
| R-14 | Excessive extension permissions and privacy exposure | Medium | High | High | Open |
| R-15 | Browser API and content script limitations | Medium | Medium | Medium | Open |
| R-16 | Zstd decoding of model artifacts | Medium | High | Medium | Mitigation implemented |
| R-17 | Model source access policy for non-Firefox clients | High | High | High | Mitigation implemented |
| R-18 | Imperfect or ambiguous Bergamot HTML tag alignment | Medium | High | High | Mitigation implemented; residual risk open |
| R-19 | Output cache cannot key on the model revision | Low | Medium | Medium | Accepted MVP limitation |
| R-20 | Duplicate-request joining resolves a route before the background resolves it | Low | Medium | Low | Accepted MVP limitation |
| R-21 | Website edits inside translated content are not re-translated | Low | Medium | Medium | Accepted MVP limitation |
| R-22 | Page-access permission and injection lifecycle | Medium | High | High | Mitigation implemented |
| R-23 | Content inside non-serializable inline elements stays untranslated | High | Low | Medium | Accepted MVP limitation |
| R-24 | Un-splittable multi-marker segments stay untranslated when the engine mis-reconstructs markers | Medium | Low | Low | Mitigation implemented (marker budget + fail-closed validation) |
| R-25 | Engine returns untranslated source fragments inside translations (copy mode) | Medium | Medium | Medium | Accepted MVP limitation; guard deferred |
| R-26 | Single-word segments translate unstably (transliteration, truncation, wrong meaning) | Medium | Medium | Medium | Accepted MVP limitation; case transformation rejected by probe matrix |
| R-33 | The pinned bindings expose no word alignment, so a term inside a sentence is not replaced | High | Medium | Medium | Accepted MVP limitation; capability-gated, mechanism tracked in R-34 |
| R-34 | The mechanism for applying terminology inside a sentence is not chosen | High | Medium | Medium | Open; seam and conformance suite in place, follow-up epic |
| R-36 | Localized interface copy drifts from the source catalog or reads wrong in an inflected language | Medium | Low | Low | Mitigation implemented; translation quality open |
| R-37 | Re-rendering the interface language freezes the popup | High | Low | Low | Mitigation implemented; freeze hidden, not removed |

## 4. Risk Details and Mitigation

### R-01: Browser Runtime Lifecycle Differences

**Description**

Chrome and Firefox have different background execution models and extension API behavior. The translation engine must operate reliably despite background context suspension, termination, and recreation.

Chrome uses an architecture where the Background Service Worker coordinates operations and an Offscreen Document hosts the translation engine. Firefox requires a different background execution strategy.

**Potential impact**
- Interrupted translation operations.
- Lost communication between the background context and EngineHost.
- Unexpected worker termination.
- Inconsistent behavior between browsers.

**Mitigation**
- Keep browser-specific runtime initialization behind a common abstraction.
- Treat background contexts as disposable.
- Avoid relying on in-memory state as the only source of truth for long-running operations.
- Implement EngineHost lifecycle management and recovery.
- Validate the architecture independently in Chrome and Firefox.
- Recover message delivery after background restarts with a bounded retry policy restricted to retry-safe request types (`transport.md` §6); partially implemented for Background ↔ Content Script communication.

**Validation**
- Test background context termination and recreation.
- Test EngineHost disconnection during translation.
- Verify recovery of pending model operations.
- Test browser startup and extension reload scenarios.

**Related documents:** `compatibility.md`, `protocol.md`, `bergamot.md`, `models.md`.

**Status note:** Content Script recovery after a background restart (delivery retry for read-only request types, idempotent runtime initialization, structured delivery-failure errors) is implemented at the messaging layer (`transport.md` §6, `content.md` §3.1). EngineHost lifecycle management is implemented (`bergamot.md` §15): browser-specific hosting behind one adapter contract, offscreen document discovery/recreation on Chrome, in-process hosting on Firefox (resolving Q-06), idempotent and single-flight lifecycle operations, worker failure monitoring with fresh-worker recovery, and status re-discovery after a background restart. Remaining open: in-extension browser validation (Chrome offscreen path, Firefox event page — manual release checklist) and operation-state recovery for model operations (`protocol.md` §11), which arrive with the model management layer.

### R-02: Bergamot WASM Integration Incompatibilities

**Description**

Bergamot integration depends on the compatibility of JavaScript bindings, WebAssembly artifacts, model files, and the runtime environment.

A mismatch between the JS glue code, WASM binary, and model format may cause initialization failures or incorrect memory handling.

**Potential impact**
- Engine initialization failure.
- Runtime crashes.
- Incorrect translation results.
- Memory corruption or resource leaks.
- Browser-specific failures.

**Mitigation**
- Pin compatible Bergamot JS and WASM versions.
- Distribute artifacts from the same verified build.
- Validate the actual APIs exposed by the selected bindings.
- Keep WASM initialization and resource ownership inside the Worker.
- Avoid relying on undocumented runtime behavior.

**Validation**
- Test engine initialization and disposal.
- Verify model loading with the selected artifact versions.
- Test supported browser environments.
- Check failure handling when initialization or model loading fails.

**Status note (2026-11-01):** The engine is pinned to Bergamot Translator v0.6.0 with a verified
glue/WASM pair (Remote Settings `translations-wasm-v2` + mozilla-central glue; see `bergamot.md`
§14). The pinned pair initializes, loads the real en→es model, and translates correctly in the
automated runtime integration suite and in a Chromium browser probe. The engine-host integration
suite additionally runs init → dispose → re-init against the real runtime. The residual part of
this risk is browser-lifecycle verification in the actual extension contexts (Chrome offscreen
hosting, Firefox event page); the hosting implementation exists (`bergamot.md` §15) and the
browser smoke checklist covers verification until it is executed in the packed extensions.

**Related documents:** `bergamot.md`, `license.md`, `compatibility.md`.

### R-03: High Memory Consumption

**Description**

Translation models and WASM runtime structures can consume substantial memory. Memory usage increases during model loading, translation, and model updates.

Pivot translation may require two models to be loaded simultaneously, further increasing memory pressure.

**Potential impact**
- Browser tab or extension crashes.
- WASM allocation failures.
- Slow model initialization.
- Memory exhaustion on devices with limited resources.

**Mitigation**
- Avoid loading models that are not required by the current translation route.
- Unload unused models when safe.
- Avoid unnecessary copies of model files and translation buffers.
- Monitor memory usage during model loading and translation.
- Keep pivot translation limited to supported scenarios.
- Account for temporary storage and old model revisions during updates.
- Keep the engine worker pool small and lazy: at most two instances, a second instance created only when every live one is busy, and released after 60 s idle, because each instance reserves its own 234 MB WASM heap and duplicates every loaded model (`bergamot.md` §15.8, `docs/benchmarks/engine-pool-spike.md`).

**Validation**
- Measure peak memory consumption during model installation.
- Measure memory usage for direct and pivot translation.
- Test repeated model loading and unloading.
- Test on devices with limited available memory.

**Related documents:** `bergamot.md`, `models.md`.

### R-04: Browser Storage Quota Limitations

**Description**

IndexedDB storage is subject to browser-specific quotas and storage policies. Available storage may be insufficient for large model files or temporary update data.

Persistent storage requests are not guaranteed to be granted.

**Potential impact**
- Failed model downloads.
- Incomplete model installations.
- Failed model updates.
- Insufficient space for temporary files during staging.

**Mitigation**
- Check available storage using `navigator.storage.estimate()`.
- Request persistent storage where appropriate without assuming approval.
- Handle quota errors explicitly.
- Use staging-and-commit installation to avoid exposing incomplete models.
- Preserve the previous model revision until the new revision is successfully installed.
- Provide clear information when storage space is insufficient.

**Validation**
- Test installation with limited available storage.
- Test quota errors during download and installation.
- Verify that failed updates do not corrupt existing model files.

**Related documents:** `models.md`.

### R-05: Interrupted Model Downloads

**Description**

Background execution may be interrupted while downloading model files. Browser termination, extension reloads, network failures, or service worker suspension may prevent downloads from completing.

The MVP does not guarantee resumable downloads.

**Potential impact**
- Incomplete model downloads.
- Interrupted installation operations.
- Additional network usage when downloads restart.
- Inconsistent operation state after browser restart.

**Mitigation**
- Persist model operation metadata and state in IndexedDB.
- Reconcile stored operation state with actual downloaded files after restart.
- Mark unrecoverable operations as `interrupted`.
- Ensure incomplete downloads are never treated as installed models.
- Support explicit retry and cancellation.

**MVP limitation**

Resumable downloads are not required for the initial release. Interrupted downloads may need to restart from the beginning.

**Future consideration**

Evaluate resumable downloads or chunk-based downloading if model sizes and usage patterns justify the added complexity.

**Related documents:** `protocol.md`, `models.md`.

### R-06: Model Artifact Integrity and Provenance

**Description**

Model files are executable input to the translation runtime and must come from trusted sources. Incorrect, corrupted, or unexpectedly modified artifacts may cause runtime failures or introduce security risks.

**Potential impact**
- Loading corrupted models.
- Inconsistent translation results.
- Supply-chain vulnerabilities.
- Distribution of artifacts with unclear licensing or provenance.

**Mitigation**
- Maintain a versioned model catalog.
- Use trusted and explicitly configured model sources.
- Verify downloaded file sizes and SHA-256 hashes.
- Keep model revisions immutable.
- Validate model metadata before installation.
- Record model source, revision, and license information.

**Validation**
- Test checksum verification failures.
- Test corrupted and incomplete model files.
- Verify that catalog metadata matches the distributed artifacts.
- Review model licenses and distribution terms.

**Related documents:** `models.md`, `license.md`, `security.md`.

### R-07: Stale Translation Results Caused by DOM Mutations

**Description**

Web pages frequently update their content through JavaScript, dynamic rendering, and SPA navigation.

A translation request may finish after the source content has changed, causing an outdated result to be inserted into the page.

**Potential impact**
- Incorrect translations displayed for updated content.
- Translation of removed or replaced elements.
- Inconsistent page state.
- Unnecessary translation work.

**Mitigation**
- Capture the source text snapshot when creating a translation request.
- Associate translation work with a generation or version identifier.
- Revalidate the DOM element and source text before applying results.
- Discard stale translation results.
- Observe relevant DOM changes using MutationObserver.
- Cancel obsolete requests where possible.

**Validation**
- Test dynamic content updates during translation.
- Test SPA navigation.
- Test removal and replacement of source nodes.
- Verify that stale results are never applied.

**Related documents:** `page-translation.md`, `protocol.md`.


### R-08: Incorrect Restoration of Original Page Content

**Description**

The single Translated page mode replaces child structures inside eligible source blocks. Rich segments may move original inline elements into a translated child structure. If the website or user mutates those parents while translation is active, restoring a stale child-node snapshot may overwrite newer content.

**Potential impact**
- Loss of website-generated updates or user changes.
- Detached or incorrectly reattached inline elements.
- Broken application state or event behavior.
- A page that is only partially restored.

**Mitigation**
- Keep references to the original nodes and their original parent/child relationships; never save or restore page HTML strings.
- Record the exact child-node sequence applied by Glyphlet for every modified parent.
- Restore a parent only while its current structure still matches the exact structure applied by Glyphlet.
- Preserve original element identity instead of cloning links or interactive nodes.
- Track page mutations and invalidate stale segment generations.
- On a restoration conflict, preserve the current page state rather than forcing an old snapshot over it.
- Keep restoration granular and make conflict propagation across nested modified parents explicit.

**Validation**
- Test changes to translated Text nodes and nested inline elements.
- Test page frameworks replacing, moving, or editing original links while translation is active.
- Test restoration after partial subtree mutations.
- Verify that repeated translation/restoration cycles do not detach source nodes or overwrite newer page data.

**Implementation status (2026-11-09)**

The renderer and restoration are implemented in `src/content/page-translation/renderer/` (issue #51): node span records for plain text, per-parent transaction records with canonical range verification for structured content, expected-content checks for renderer-created Text nodes, terminal conflict decisions, and rollback on commit failure. MutationObserver-driven invalidation (`page-translation.md` §9) is not implemented yet, so the mutation-tracking part of the mitigation awaits the scheduling integration.

**Related documents:** `page-translation.md`.


### R-09: Unsafe Translated HTML and XSS Vulnerabilities

**Description**

Structured page translation uses Bergamot's HTML-processing output. The output remains untrusted: page text is translated locally, but may contain attacker-controlled markup-like content, malformed structures, or unexpected attributes.

**Potential impact**
- Script execution in the context of the visited website.
- Unauthorized DOM manipulation.
- Exposure of page data.
- Corruption of the source DOM or renderer-owned state.

**Mitigation**
- Serialize only a strict allowlist of inline elements; escape Text nodes and remove all source attributes before translation.
- Use DOMPurify with an explicit allowlist for returned tags and the single internal reference attribute.
- Do not allow URL-bearing attributes, event handlers, styles, custom elements, or arbitrary data/ARIA attributes in the returned fragment.
- Validate each marker against the in-memory source-node registry and require a one-to-one mapping.
- Build the final DOM through DOM APIs; never assign translation output to `innerHTML`.
- Reject the whole segment if sanitization or structural validation changes or removes a required marker.

**Validation**
- Test script-like translated text and malicious markup-shaped input.
- Test event handler attributes, dangerous URL schemes, namespace tricks, malformed nesting, and unknown tags.
- Test unknown, missing, duplicated, and mismatched reference markers.
- Verify that the sanitized fragment cannot execute scripts or change link destinations.

**Implementation status (2026-11-09)**

Implemented in `src/content/page-translation/renderer/`: the sanitizer runs DOMPurify 3.4.17 with the validated configuration from `security.md` §4.2, structural validation enforces one-to-one marker mapping and nesting parity, and the final structure is built through DOM APIs only. The mitigation items are covered by unit tests; live-browser verification remains part of the page-translation integration task.

**Related documents:** `security.md`, `page-translation.md`.

### R-10: Translation Queue Performance Bottlenecks

**Description**

The MVP uses a sequential translation queue inside the Bergamot Worker. This simplifies resource management but limits throughput when translating large pages or processing multiple requests. Additionally, the discovery pass is fully synchronous and runs before the scheduler sees any work: the traversal, segmentation, and enqueueing of a large document happen in one task and cannot be interrupted mid-flight (page-translation.md §6.4 covers the scheduling side; chunked traversal is a dedicated follow-up).

**Potential impact**
- Long translation delays.
- Backlog growth on large pages.
- Delayed handling of user-initiated translations.
- Poor responsiveness when multiple tabs request translation.

**Mitigation**
- Use bounded batches.
- Prioritize visible content over content outside the viewport.
- Apply backpressure when the queue grows.
- Support cancellation of obsolete requests.
- Avoid loading unnecessary content into the translation queue.

**MVP decision**

Keep one sequential queue per Worker until the actual Bergamot binding and runtime behavior are validated.

Parallel execution inside one engine instance remains excluded: it would require WASM threads and `SharedArrayBuffer` and unverified thread safety for the pinned build.

**Implementation status (2026-12-08)**

Throughput is now obtained across Workers instead of waiting for one queue to drain. The Chrome offscreen host composes up to two unchanged EngineHost instances behind `createEngineHostPool`, dispatching whole `engine.translate` requests to the least busy worker, growing lazily, and releasing an idle extra worker after 60 s (`bergamot.md` §15.8, `src/engine/host/engine-host-pool.ts`). The wired protocol, `EngineHostAdapter`, the bridge, and the per-worker queue are unchanged; Firefox still runs a single instance because the pool was measured in Chromium only.

Measured warm in headless Chromium (`scripts/engine-pool-spike/`, raw output `docs/benchmarks/engine-pool-spike.md`): 1.88x direct and 1.87x pivot throughput at pool size 2, 1.90x for both through the shipped pool, no per-request latency regression (direct p50 +4.2%, pivot operation p50 −47%), and 1.47x for the rejected per-leg binding. The residual risk is the price rather than the behaviour: each extra instance reserves its own 234 MB WASM heap and duplicates every loaded model, so model caps are per instance and the mitigation is the idle release, not a shared heap.

**Validation**
- Measure translation throughput on representative pages.
- Test multiple simultaneous translation requests.
- Measure queue growth and cancellation latency.
- Evaluate whether prioritization provides sufficient responsiveness.
- Done for the engine part: pool throughput, latency, memory and bring-up cost measured in Chromium (see above). Still open: end-to-end page translation in the packed MV3 extension and in Firefox, where the pool is not enabled.

**Related documents:** `bergamot.md`, `page-translation.md`, `protocol.md`.

### R-11: Unsupported or Unavailable Translation Routes

**Description**

Not every source and target language combination may be available as a direct translation model.

Pivot translation may provide an alternative route, but it requires multiple models and may introduce additional latency and quality degradation.

**Potential impact**
- Translation unavailable for selected language pairs.
- Increased memory consumption.
- Longer translation time.
- Lower translation quality due to multiple translation stages.

**Mitigation**
- Maintain an explicit model catalog.
- Use RoutePlanner to determine available direct and pivot routes.
- Limit pivot routing to at most one intermediate language in the MVP.
- Verify that every selected route is supported by the actual Bergamot runtime.
- Inform the user when no supported route exists.
- Implemented (issues #47, #60): the TranslationService resolves ordered candidates on the background, executes a pivot as two sequential single-model worker calls, holds one usage lease across both models, releases it on every exit, and reports missing models with `MODEL_NOT_FOUND` instead of downloading implicitly (`protocol.md` §6.1). A ready pivot is selected when the direct route is missing or its models fail to load; a translation failure after route selection does not retry another candidate.
- Spike (issue #60, 2026-11-30, pinned `uk-en` + `en-es`; harness `src/engine/worker/pivot-spike.integration.test.ts`, raw output `docs/benchmarks/pivot-spike.json`): sequential legs and `translateViaPivoting` both produced correct final text and preserved HTML markers. Cold latency was 196.8 ms sequential vs 45.1 ms native; warm medians were 42.2 ms vs 40.7 ms. Both models stayed loaded; Node RSS moved 55.3 MB baseline → 304.2 MB after both loads → 522.6 MB after translation, and WASM linear memory grew 46.9 MB. The native API returns no intermediate text and no per-leg attribution, so sequential calls are the production strategy; native remains an unused optimization.
- Performance (2026-12-07, Playwright Chromium 1.59, warm engine, installed `vi-en` + `en-ml`): the TranslationService now keeps its own engine-ready flag and loaded-model set, skips the per-request `initialize`/`loadModel` exchanges, memoizes `checkModel`, and the page scheduler keeps two operations in flight. A fresh 40-paragraph page translated through the `vi→en→ml` pivot dropped from a 1429 ms median to a 1267 ms median (−11.3%, four runs each, reloading the page between runs). On the text path, 48 ready requests dropped from 985 ms sequentially to 851 ms with two in flight (−13.6%); the caches alone accounted for −7.7% and the two-in-flight scheduler for −8.7%. Adapter call counts per request fell from 6 to 2 for pivot and from 4 to 1 for direct routes. The engine work remains the floor: one pivot segment costs roughly two model runs, so the next step for real parallelism is a pool of engine workers, not more content-side concurrency.
- Exchange accounting (2026-12-07, pinned engine; harness `src/background/translation/pivot.integration.test.ts`, raw output `docs/benchmarks/pivot-segments.json`): the per-segment overhead the hypothesis described is gone — a warm pivot segment costs exactly two engine exchanges (`translate` for each leg) and no `initialize`, `loadModel`, `unloadModel` or `getStatus`, and the model-availability check answers from the cache instead of reading IndexedDB. The counted exchanges are recorded in the benchmark artifact and asserted by the harness, so a regression that puts an initialize or a model load back into the per-segment path fails the test. The cold request still pays one `initialize` and one `loadModel` per model (378 ms for the first pivot segment: 20 ms initialize, 147 ms for two model loads, 208 ms for the two legs).
- Cold-path overlap (2026-12-07, measured, rejected): loading the second pivot model while the first leg translates does not shorten the cold request — a serialized cold pivot measured 194.6 ms against 192.9 ms for the overlapped one, and the model files are read in 4-9 ms of the 72 ms a load takes. The worker's event loop is blocked by the translation, so the WASM registration of the second model cannot start earlier. No overlap was implemented.
- Route resolution (2026-12-07): the catalog resolver walked all 114 catalog models on every request, and the page path asks for the same pair once per segment: 1400 resolutions cost 116 ms (0.083 ms each), about 9% of a 1400-segment page. The resolver is now answered from a per-pair cache in the catalog, which is frozen while it is loaded: the same 1400 resolutions cost 0.21 ms.
- Next lever, measured but not implemented (2026-12-07; harness `src/engine/worker/pivot-spike.integration.test.ts`, raw output `docs/benchmarks/pivot-spike.json`): one WASM call that carries many segments amortizes the per-call overhead. Translating 16 short segments cost 151.1 ms one segment per call, 135.1 ms two per call, 124.2 ms four per call, 123.3 ms eight per call and 121.9 ms sixteen per call — 9.44 ms per segment down to 7.62 ms (−19.3%). The page path still sends one segment per call, and the page scheduler keeps two operations in flight, so the reachable batch is two segments (−10.6% of the engine time). Turning that into a win means grouping segments outside the current one-segment-per-request contract, which changes the cancellation model of the page path; the work is not scheduled. The other lever — a pool of engine workers — has since been measured and implemented (next bullet). The artifact is a snapshot of one run: the harness writes it on every run, and a run that shares the machine with other tests reports higher and noisier numbers.
- Engine worker pool (2026-12-08, implemented for Chromium; harness `scripts/engine-pool-spike/`, raw output `docs/benchmarks/engine-pool-spike.json`, write-up `docs/benchmarks/engine-pool-spike.md`): the pivot cost is now attacked with parallelism across engine workers instead of more content-side concurrency. A pool of at most two unchanged EngineHost instances behind `createEngineHostPool` dispatches whole translate requests (`bergamot.md` §15.8). Warm, headless Chromium, pinned build, `uk-en` + `en-es`, one segment per request: direct 30.03 → 15.97 ms per segment (1.88x), pivot 45.44 → 24.36 ms per operation (1.87x), and through the shipped pool 29.93 ms per segment single-stream with one host created, 15.83 ms per segment and 23.96 ms per pivot operation with two (1.90x). Handing each leg to its own instance gives only 1.47x, which is why the pool binds requests. Peak RSS of the browser process tree: 358 MB engineless baseline, 712 MB with one worker, 946 MB with two, 570 MB after teardown — the marginal second worker is +234 MB tree / +237 MB renderer, i.e. the 234.3 MB `BERGAMOT_INITIAL_MEMORY` reservation, and it is recovered when the worker is terminated. Bring-up of the second worker under load costs 152.2 ms (17.6 ms init, 134.6 ms for both model loads) and ~5% throughput during that window, so the instance is created lazily and released when idle.

**Open question**

Browser peak memory for two simultaneously loaded models was measured in headless Chromium on 2026-12-08 (`docs/benchmarks/engine-pool-spike.md`): one worker 712 MB tree / 534 MB renderer, two workers 946 MB / 771 MB, teardown returning the reservation. What remains a release check is the same measurement inside the packed MV3 offscreen document (the spike ran in a plain page, and its model bytes were already in the page rather than read from IndexedDB) and on Firefox, where the pool is not enabled.

**Validation**
- Test direct translation routes.
- Test supported pivot routes, including both missing models, a ready pivot behind a missing direct model, a partial load, cancellation during preload, between legs and during the second leg, and dictionary application per leg.
- Verify behavior when required models are missing.
- Compare pivot translation quality and latency with direct translation.

**Related documents:** `models.md`, `bergamot.md`.

### R-12: Incorrect Text Segmentation and Language Detection

**Description**

Web pages contain mixed languages, nested inline elements, dynamically generated content, and non-translatable regions.

Incorrect segmentation may produce incomplete or contextually incorrect translations.

Automatic language detection may also select an incorrect source language, especially for short or ambiguous text fragments.

**Potential impact**
- Incorrect translation context.
- Broken inline formatting.
- Untranslated content.
- Unnecessary translation requests.
- Poor translation quality.

**Mitigation**
- Group related inline text nodes into logical segments.
- Respect explicit language attributes and inherited language settings.
- Exclude unsupported and non-translatable elements.
- Allow explicit user language settings to override automatic detection.
- Avoid translating segments that cannot be classified reliably.
- Keep segmentation and language detection separate from rendering.

**Validation**
- Test mixed-language pages.
- Test nested inline elements.
- Test short and ambiguous text fragments.
- Test pages with nested `lang` attributes.
- Test dynamically inserted content.

**Related documents:** `page-translation.md`, `dictionaries.md`.

### R-13: Lost Asynchronous Operation Events

**Description**

Long-running model operations may outlive the background context or the original communication channel. Progress events may be missed after a background restart or temporary disconnection.

**Potential impact**
- Incorrect progress display.
- Inconsistent operation state.
- Operations appearing stuck.
- Duplicate or conflicting operation handling.

**Mitigation**
- Assign a persistent `operationId` to each accepted long-running operation.
- Store operation metadata and state in IndexedDB.
- Treat events as notifications rather than the only source of truth.
- Provide an operation status query.
- Reconcile operation state after background restart.
- Update persistent state before emitting terminal events.

**Validation**
- Test background restart during model download.
- Test missed progress and completion events.
- Verify that the popup can recover current operation status.
- Test duplicate cancellation and status requests.

**Related documents:** `protocol.md`, `models.md`.

### R-14: Excessive Extension Permissions and Privacy Exposure

**Description**

A page translation extension may require access to website content. Broad permissions increase the potential impact of implementation vulnerabilities and reduce user trust.

Although translation is intended to run locally, model downloads and other external requests still involve network communication.

**Potential impact**
- Unnecessary access to page content.
- Reduced user trust.
- Increased attack surface.
- Accidental transmission of page content outside the browser.

**Mitigation**
- Request only permissions required by implemented functionality.
- Prefer optional permissions where practical.
- Keep translation processing local.
- Do not transmit page content to external translation services.
- Restrict external requests to documented model sources and necessary update resources.
- Automatic page translation declares `http://*/*` + `https://*/*` as required host permissions, granted at install in Chrome and ad hoc in Firefox; the manifest keeps no `<all_urls>` access, both schemes are required, and revocation tears active runtimes down.
- Document all permissions and their purposes.
- Validate that telemetry or diagnostics do not collect page content.

**Validation**
- Review the manifest permissions.
- Inspect outbound network requests during translation.
- Verify that page text is not sent to external services.
- Test extension behavior when optional permissions are denied.

**Related documents:** `compatibility.md`, `security.md`, `models.md`.

### R-15: Browser API and Content Script Limitations

**Description**

Browser extensions operate under restrictions that may prevent scripts from accessing certain pages, frames, browser-controlled interfaces, or document contexts.

Some websites also use Shadow DOM, complex iframe structures, or isolated rendering mechanisms that may not be fully supported by the MVP translation pipeline.

**Potential impact**
- Translation unavailable on certain pages.
- Incomplete translation of embedded content.
- Browser-specific implementation differences.
- Unexpected failures on websites with complex DOM structures.

**Mitigation**
- Define explicit browser support and permission requirements.
- Document unsupported page types and URL schemes.
- Handle injection failures gracefully.
- Avoid assuming that all page content is accessible through a single document tree.
- Keep browser-specific behavior isolated.
- Treat Shadow DOM and cross-origin iframe support as explicit compatibility decisions rather than implicit requirements.

**Validation**
- Test supported and restricted page types.
- Test pages containing iframes.
- Test representative Shadow DOM implementations.
- Verify behavior when content script injection is unavailable.

**Related documents:** `compatibility.md`, `page-translation.md`.

### R-16: Zstd Decoding of Model Artifacts

**Description**

Remote Settings model attachments are physically zstd-compressed (`application/zstd`), so the extension must decode them itself. The native `DecompressionStream('zstd')` API is not available across the target browsers (it is not part of the current Firefox release set and is recent in Chromium), which forces a bundled decoder. The chosen pure-JavaScript decoder (`fzstd`) documents a maximum back-reference distance of 2^25 bytes, which can fail on streams compressed at ultra levels (20+) with decompressed sizes above 32 MiB; the catalog already contains nine attachments between 41 and 60 MiB. Chrome MV3 service workers have no `Worker` constructor, so the Chrome decode worker cannot be hosted in the background context and runs in the Offscreen Document instead, with the service worker relaying compressed chunks over the transport; Firefox hosts the worker in the background event page directly.

**Potential impact**
- Models above the decoder's window limits fail to decode and cannot be installed.
- Synchronous decompression on the background thread would stall message handling.
- Upstream changes to Remote Settings compression parameters could invalidate the decoder choice.

**Mitigation**
- `fzstd` is used as the single decoding path inside a dedicated Web Worker, with per-attempt decoder lifecycle and bounded transferable messages (`models.md` §7.3). On Chrome the worker is hosted in the Offscreen Document and the service worker pushes base64-encoded compressed pieces through the internal `zstd.push`/`zstd.close` relay, because service workers cannot construct workers; on Firefox the worker runs directly in the background event page.
- The back-reference window constraint was verified against every current catalog attachment larger than 32 MiB (all nine files decode with correct SHA-256, verified 2026-11-03).
- Wire and decoded SHA-256 verification catch any decode failure before installation, so an incompatible artifact fails the download instead of corrupting storage.
- If a future catalog attachment exceeds the decoder's limits, the fallback decision is a full WASM zstd decoder, not a partial native-only branch.

**Validation**
- Decode the largest catalog attachments with the pinned decoder and compare SHA-256 against catalog metadata (done for all files above 32 MiB; repeat when the catalog is regenerated).
- Chrome MV3 Service Worker hosting was tested during the issue #46 smoke: the service worker cannot construct workers, the offscreen relay decodes correctly, and the worker heap stays bounded; Firefox event-page hosting passed the same end-to-end run.
- Peak offscreen-side heap during a 21.7 MB model download/commit measured at ~50 MB in Chrome headless with the smoke CDN; the staging and commit paths remain bounded by the 4 MiB chunk size plus one file Blob per commit.

**Related documents:** `models.md` §7.3, §9.5, `security.md` §7.

### R-17: Model Source Access Policy for Non-Firefox Clients

**Description**

Mozilla's attachment CDN (`firefox-settings-attachments.cdn.mozilla.net`) applies client filtering: requests carrying a Chrome User-Agent are answered with `406 Not Acceptable`, while Firefox, Chromium and user-agent-less requests succeed (verified 2026-11-06 with the exact catalog URLs). This is a server-side policy, not a transport or code issue: the extension's own fetch from a Chrome MV3 service worker or extension page receives the same 406, and no CORS header is served, so even the response body is inaccessible.

**Potential impact**
- In real Chrome, downloads of models from the official Mozilla source fail with `MODEL_DOWNLOAD_FAILED` even though the pipeline itself is correct.
- The failure is explicit and safe (no staging leftovers, no installation), but the feature is unusable for Chrome users until a permitted source exists.

**Mitigation**
- Chrome-side requests to the attachment CDN rewrite the `User-Agent` header (and drop `Sec-CH-UA` client hints) through a declarativeNetRequest static rule scoped to `firefox-settings-attachments.cdn.mozilla.net` only. DNR header modification applies to service-worker fetches, which raw header manipulation from the fetch call does not. The rule is Chrome-only (`declarativeNetRequest` permission is not requested in Firefox, which needs no rewrite).
- The rewritten request is verified against the live CDN: both the lex icon file (1.36 MB) and the 42.9 MB `en-ko` model download with `200` and byte-exact SHA-256 matches against the catalog wire digests.
- The rule's scope is a single documented domain; no other request is modified. The UA value must track the Firefox release line and be re-validated when Mozilla changes the attachment access policy.
- A configured, verified Glyphlet mirror (`models.md` §5.3–5.4) remains the fallback if Mozilla blocks header rewrites; today no mirror is configured.

**Validation**
- Reproduced the policy out-of-browser: `Firefox` UA → 200, `Chrome/159` UA → 406, no UA → 200.
- Verified the DNR rewrite on the wire with a local HTTPS server logging the received `User-Agent`, and end-to-end against the live CDN with byte-exact digests (2026-11-06).
- Re-test when Mozilla changes attachment access policy; if rewrites stop working, Chrome downloads fail explicitly and the mirror decision returns.

**Related documents:** `models.md` §5.2–5.4, `license.md` §2.

**Related documents:** `models.md` §7.3, §9.5, `security.md` §7.

### R-18: Imperfect or Ambiguous Bergamot HTML Tag Alignment

**Description**

Bergamot reconstructs inline markup using internal source-to-target hard alignment. This is more suitable than application-level matching of translated words to source Text nodes, but the reconstruction is not guaranteed to be perfect. Translation can reorder words, make a tagged phrase discontinuous, split one source tag into multiple output occurrences, or produce output that cannot be mapped back to a single original DOM element.

**Potential impact**
- A link or emphasis element may cover the wrong target words.
- Reconstructing a source element more than once may break link identity or event behavior.
- Empty or void elements may be moved or lost.
- A malformed or ambiguous result may corrupt the source segment if accepted.

**Mitigation**
- Send only a constrained inline-markup representation to Bergamot with source attributes removed.
- Require the pinned build to preserve the generated reference marker.
- Reuse an original source element only when its returned marker is present exactly once and the tag name matches.
- Require the relative nesting of marked elements to remain compatible with the original DOM; reject unexpected reparenting.
- Reject the whole segment on missing, duplicate, unknown, or malformed markers; do not clone live links or repair output with heuristics.
- Leave unsupported segments unchanged, without an adjacent translation fallback.

**Validation**
- Run real-engine tests against the pinned glue/WASM artifacts for nested inline elements, link labels, reordered phrases, discontinuous tag spans, empty elements, malformed markup, and multi-sentence segments.
- Inspect output structure, not only translated text quality.
- Verify the original anchor node, attributes, and event listeners are preserved on accepted segments.

**Implementation status (2026-11-09)**

Marker preservation and identity-preserving reuse are implemented and verified against the pinned runtime for a link and nested formatting through the en-es HTML-mode integration test (`engine-worker.integration.test.ts`). Discontinuous tag spans, empty or void elements, and long multi-sentence outputs are not covered by fixtures yet; the renderer's conservative rejection rules handle them by leaving such segments unchanged, so the residual alignment risk stays open.

**Live-run observations (2026-11-16, Wikipedia article with ~1120 segments)**

- A small share of segments (~1%) is rejected with duplicated reference markers — the engine split a sentence that crosses an inline element and re-emitted its tag per sentence fragment. The renderer rejects the whole segment (the marker no longer occurs exactly once); the segment stays untranslated and is retryable, because rejected results are never written to the output cache and a retry re-requests them from the engine.
- The engine can also move link text out of its element while keeping the marker count intact; such outputs map back unambiguously and render, so the visual result is produced by Bergamot's HTML mode, not by Glyphlet's matching.

**Related documents:** `bergamot.md`, `page-translation.md`, `security.md`.

### R-19: Output Cache Cannot Key on the Model Revision

**Description**

`page-translation.md` §12.5 lists the model revision as part of the output cache key, but the resolved route (and therefore the revisions it uses) is a background-side fact: the content script learns it only from the response. The content-side cache keys on the request inputs (languages, format, serialized payload) and stores the used route as metadata.

**Impact**

If a model binary is updated (staged-and-committed) while a page session lives, cached translations produced by the old revision remain valid answers for the same input but are not re-fetched. The cache is session-scoped (page lifetime), so the window is the current page only.

**Mitigation**

Accepted for the MVP: the cache is bounded and session-scoped, and model updates are rare user-initiated operations. A future protocol extension can carry the model revision in `TranslationResult` if the impact proves material (`page-translation.md` §12.5, `content.md` §9). The terminology layer solved the same shape of problem and shows the route: every result echoes a dictionary fingerprint, the page caches key on it, and a version that no longer matches clears the cache once (`dictionaries.md` §11).

### R-20: In-Flight Join Resolves Before the Background Route

**Description**

Identical translation payloads join one in-flight request before any route exists content-side; the route is pinned by the background lease at dispatch. A model deletion that lands between the join and the settlement gives the joined subscriber a result produced by the earlier route.

**Impact**

The joined result is still a valid translation for the same language pair produced by a supported route; the user-visible effect is at most a different model variant for one page session.

**Mitigation**

Accepted for the MVP: model deletion is a rare user-initiated operation and the background route resolution is deterministic within a background session. Content-side tests pin the fan-out behavior (`content.md` §9).

### R-21: Website Edits Inside Translated Content Are Not Re-Translated

**Description**

When the website edits a node the renderer owns, the change is not re-segmented into a new source segment (page-translation.md §9.4): the edit surfaces as a restoration conflict instead. The same applies to newly added content inside a region that intersects renderer-owned content or existing segments — it is skipped conservatively, because re-segmenting it would capture translated text.

**Impact**

Translated regions edited by the website keep their stale translation until the next full translation run; newly appended text next to applied content stays untranslated until then.

**Mitigation**

Accepted for the MVP under the mutation-handler invariant: own operations never damage the page, foreign changes are never destroyed, and conflicting segments are safely skipped. Extending re-segmentation into managed parents requires renderer record-model work beyond the MVP (content.md §9, issue #51 contract).

### R-22: Page-Access Permission and Injection Lifecycle

**Description**

Page translation previously used the activeTab model for a manual banner reveal (issue #53). Automatic display needs access without a popup gesture, so the 2026-11-16 integration declares `http://*/*` + `https://*/*` as required host permissions; Chrome grants them at install. When both schemes are granted, the background injects the content runtime on completed http/https navigations and synchronizes already-open tabs; a partial or revoked grant keeps automatic mode off. Revocation is handled by a best-effort `ui.page.teardown`, and the runtime is never injected into restricted pages (`chrome://`, the Web Store, PDF viewers and similar targets).

**Impact**

The install-time grant is broad and increases the impact of a content-script vulnerability; the install prompt shows full site access. Automatic display relies on declared `documentElement.lang` and starts only when it matches an executable direct pair. Teardown after revocation can miss a tab when tab messaging fails, leaving the runtime until navigation. Firefox treats MV3 host permissions as ad hoc: injection stays off until the user grants them through the browser's extension UI, and Firefox versions without the MAIN-world SPA hook fall back to popstate-based navigation detection. In Chrome page access is granted at install; in Firefox it may remain ungranted.

**Mitigation**

The manifest declares no `<all_urls>` and no static content scripts; both schemes are required, every injection is gated on `permissions.contains`, and revocation disables further injection and requests a teardown. The content runtime validates document sessions and sender identity at every boundary. Auto-show is silent when language metadata is absent or ambiguous. Manual page controls are always available in the popup. Pages that cannot be injected are reported as unavailable rather than as engine failures (content.md §6.1, `compatibility.md` §6.2/§7).

### R-23: Content Inside Non-Serializable Inline Elements Stays Untranslated

**Description**

Inline-display elements outside the serializer allowlist (`var`, `dfn`, custom elements) are transparent to discovery: their text joins the surrounding run, but they are not serialized and the renderer cannot rebuild them. A run crossing such an element is structurally conflicted and excluded at discovery (page-translation.md §2.3), together with text left inside an inline subtree whose serialization was dropped at a block boundary. This includes the surrounding text of the same run, so a list whose entries each cross a non-allowlist element stays entirely untranslated. Before the 2026-11-16 fix these runs were dispatched anyway and always failed at the renderer with a stale-source rejection, so the visible coverage is unchanged; the failure moved from a late renderer rejection to an honest discovery-time conflict.

An allowlisted inline element whose subtree contains an excluded descendant — a link wrapping inline code, `<a><code>…</code></a>`, a common MDN shape — used to conflict its enclosing run the same way, leaving whole paragraphs untranslated. Since 2026-12-17 such an element is treated as a run boundary (page-translation.md §2.3): it is not serialized into the parent run and instead becomes a run container. Eligible descendants are visited, while excluded children stay untouched and surrounding text forms separate runs. The loss is limited to the excluded descendants. Earlier measurements of the boundary-only implementation on the MDN JavaScript page by pasting its DOM: discovery runs 71→103, conflicted runs 5→0; the definition's second paragraph, the tail of the comparison paragraph and three guide paragraphs built from `a > code` links now translate around their links instead of staying entirely in English.

The same guarantee applies to DOM nodes the token stream cannot represent at all — HTML comments and `display:contents` elements inside a serialized parent: their segments are rejected at apply (`noncontiguous-range`, "untracked child nodes"). A live run against a large Wikipedia article (2026-11-16, ~1050 dispatched segments) measured 47 such rejections (~4.5%); before the scheduling fix most of these segments were silently dropped by queue backpressure instead of reaching the renderer.

**Impact**

Citation lists, bibliography blocks and any block whose text crosses a non-allowlist inline element keep their original language; paragraphs containing HTML comments (common in wiki markup) are rejected whole. Since 2026-12-17 an allowlisted inline element containing excluded content becomes a local run container: eligible text inside and around it translates while its excluded children stay unchanged. This covers links with SVG icons and citation wrappers with style elements. Visible aria-hidden labels are also eligible; aria-hidden alone is not a visual-hiding signal. The partial-translation status now reflects this through `counts.skipped` (discovery conflicts) and `counts.failed` (renderer rejections), so the untranslated share is visible instead of silently reported as fully translated.

A live re-check (2026-11-26, en→ru) sized this gap on two large articles and the policy change that followed closed most of it. Before it, reference-list entries whose text crossed a `cite` accounted for 69% of the untranslated Latin characters left in visible leaf blocks on `en.wikipedia.org/wiki/Dog` (31 232 of 45 418), with 265 of 278 visible entries in the source language, and Parsoid emitted `<link rel="mw:*">` annotations inside paragraph markup — an element that renders nothing but was neither in the serializer allowlist nor in the exclusion set. After `cite` joined the allowlist and metadata elements became transparent (page-translation.md §2.3), the same two articles measured: `Cat` discovery conflicts 287→104 runs, applied segments 1320→1403, translated blocks 525→544, source-language blocks 299→216, and visible reference entries with a `cite` 43→125 of 265; `Dog` discovery conflicts 310→107, applied segments 1179→1303, visible reference entries 42→148 of 278, and Latin characters left in visible leaf blocks down to 24 001.

Two results of that re-check are limitations rather than wins, and they belong to other risks. First, roughly half of the newly dispatched volume does not translate: failures rose from 270 to 370 on `Cat` and 331 to 427 on `Dog`, 365 and 423 of them respectively reported as `unstable-markers` — the opened citation content is now R-24 work, not R-23 (R-24, "Impact"). Second, the remaining discovery conflicts are the other elements citation templates nest in the same entry: 90 of the 104 remaining `Cat` conflicts and 95 of 107 on `Dog` are `structure` inside `<li>`, where `bdi` (48 and 49 occurrences) is the most frequent non-allowlist inline element. Paragraphs carrying a Parsoid `<link>` still show no gain on their own (2 of 7 visible on `Cat` both before and after): the annotation is no longer what blocks them, the multi-marker shape of the surrounding paragraph is.

**Mitigation**

Accepted for the MVP: serializing these elements would widen the sanitizer allowlist (security.md §4.2) and require the renderer to rebuild elements it deliberately does not own; re-parenting the text around them would change the page DOM. `cite` was taken through this trade-off on 2026-11-26 and the measured result is positive (coverage above, no correctness cost — the sanitizer still strips every attribute from it), so the same step is available for the next tag; `bdi` is the obvious candidate and the only one the measurement singles out. Extending discovery to flag comment/`display:contents`-bearing runs as conflicts (moving the remaining rejections to `skipped`) is a possible follow-up; a dedicated representation for unsupported inline elements (serialize with markers and rebuild by identity) would remove the gap and needs design work in the renderer's structured-builder contract.

**Related documents:** `page-translation.md`, `content.md`, `security.md`.

### R-24: Un-Splittable Multi-Marker Segments Stay Untranslated When the Engine Mis-Reconstructs Markers

**Description**

The pinned Bergamot build mis-reconstructs reference markers on specific multi-marker shapes: three sibling anchors in one sentence duplicate the first marker and empty later ones, and a nested-marker sentence can empty an inner marker while its text escapes the element (bergamot.md §6.5; pinned by `engine-marker-duplication.integration.test.ts`). The segmenter therefore enforces a marker budget of one marker per segment, splitting runs at sentence boundaries and at depth-0 boundaries directly before inline elements (page-translation.md §5.2). Runs that cannot be split further — nested inline markup inside one sentence, such as Wikipedia citation superscripts (`<sup><a><span><span>[</span>1<span>]</span></a></sup>`) — ship as is, and the renderer rejects them when the engine empties or duplicates a marker whose source held meaningful text. A live sweep across large sites (2026-11-20, before/after the budget) measured GitHub failed 15→4, github.blog/changelog 135→0, MDN 29→2; Wikipedia kept 67 fail-closed rejections, dominated by citation superscripts, against 196 additional applied segments.

A live re-check (2026-11-26, en→ru, `en.wikipedia.org/wiki/Cat`, 1590 dispatched segments) found that most citation-superscript rejections were reported as `stale-source` rather than as marker corruption, and traced it to the fallback retry itself: `trimChain` in `fallback-split.ts` kept the chain entries standing above the new fallback container instead of the ones between the recorded element and that container, so every fallback segment whose text sat more than one inline level below its container failed the structured builder's ancestor-chain check by construction, after the engine work had already been spent. With the slice direction corrected the same run reports no `stale-source` rejections at all (301→270 failed, 1289→1320 applied), and the citation superscripts surface as the documented `unstable-markers` failures. Visible coverage moved by one text block, because these segments carry bracket digits rather than prose.

`unstable-markers` is now the dominant failure mode, not a rare one. After `cite` joined the serializer allowlist and metadata elements became transparent (R-23, same day), a live run measured 365 of 370 rejections on `en.wikipedia.org/wiki/Cat` and 423 of 427 on `en.wikipedia.org/wiki/Dog` as `unstable-markers`, and the shapes are almost entirely fallback segments: 263 of the `Cat` and 326 of the `Dog` rejections are four-marker `format: 'html'` fallback children. A citation entry is close to the worst case the fallback path can build: once the wrapper span, the `cite`, its nested `<i>`/`<a>` and the backlink anchors are all serialized, the span carries several markers, and because the fallback never recurses, its children ship with four or more of them and break. The engine itself is not the limit here: the pinned en→ru runtime reconstructs a three-marker citation payload (`cite` + nested `i` + `a`, meaningful text in each) correctly, so the corruption appears at the marker counts and shapes the fallback produces.

**Impact**

Citation superscripts, reference brackets and any sentence whose nested inline structure cannot be split keep their original language. The empty-marker validation prevents a worse outcome observed in the probe: silently applying an output where a link's text was moved outside the link, which would erase or misplace link content.

**Mitigation**

Mitigated by the marker budget, fail-closed validation and progressively smaller fallback segments (bergamot.md §6.5, page-translation.md §5.2). Since 2026-12-17 nested fallback children may split again after a marker or background HTML-structure rejection, provided every child has fewer markers than its parent. The strict decrease bounds retry depth without weakening source identity, cancellation or output validation. More requests and reduced phrase context are the trade-off; malformed output and failed plain-text translations still remain unapplied. Unit tests cover repeated rejection, finite completion, original-node restoration and stale/cancelled work. The earlier live measurements above predate this mitigation; live coverage with the new build remains unverified.

Relocating budget cuts away from the marker-adjacent position to clause punctuation boundaries was evaluated against the real engine (2026-11-20, en→ru probes) and rejected: a single-marker payload carrying meaningful text before the marker deterministically corrupts the output — the sentence-final period after the marker is wrapped in a duplicated marker, a short single-word marker mid-clause comes back empty, and trailing text can come back with garbled marker content — while the same marker payload without preceding text reconstructs cleanly. Marker-isolated cuts are therefore load-bearing for output validity, and the dangling-clause fragments they produce are an accepted quality cost.

**Related documents:** `bergamot.md`, `page-translation.md`.

### R-25: Engine Returns Untranslated Source Fragments Inside Translations (Copy Mode)

**Description**

On fragmented or marker-heavy input the pinned en→ru model sometimes returns the source text (or a large verbatim portion of it) inside an otherwise translated segment instead of translating it, while marker structure stays valid and the output passes render validation. Observed live on MDN (2026-11-20): a sentence split at an inline marker was translated only in its first word («С тех пор map builds a new array, calling it…»), and the rest of the source came back verbatim. The cause is model degradation on truncated contexts, not a pipeline defect: the full sentence translates (imperfectly) in both text and HTML modes.

**Impact**

Readers see mixed-language fragments presented as translation. The frequency is low and concentrated on marker-dense pages, but the output is applied because it is structurally valid.

**Mitigation**

Accepted for the MVP. A candidate guard — rejecting a plain-text translation that repeats a long consecutive run of source tokens verbatim — was considered and deferred: it risks rejecting legitimate long quotations and preserved proper names, needs a relative-length threshold and stable tokenization tuned on collected examples, and must be counted as a distinct skip reason separate from DOM conflicts. The remaining options (better catalog models, engine-side fixes) are tracked through the model catalog rather than a heuristic filter.

**Related documents:** `page-translation.md`, `bergamot.md`.

### R-26: Single-Word Segments Translate Unstably

**Description**

The pinned en→ru model is unreliable on standalone single-word inputs, which the page pipeline produces for navigation labels and buttons. A 61-word UI-label matrix probed against the real engine (2026-11-20) showed the failure is word-specific in both directions and includes three shapes: transliteration of the capitalized form (`Destinations` → «Дестины», `Toggle` → «Тоггл», `Skip` → «Скип»), mid-word truncation of the generated word (`travel` → «Пут» from «Путешествия», `calendar` → «календа», `Privacy` → «Конфиденци»), and wrong-meaning translations (`checkout` → «выезд», `cart` → «теле и корзина»). The same word can translate correctly in one case and fail in the other, and a trailing period reshuffles but does not remove the instability.

**Impact**

Short interface labels translate into non-words, truncated words, or wrong meanings with no structural validation signal: the output is a valid word-shaped string, so the fail-closed renderer checks cannot detect it. Popup text translation of single typed words hits the same model behavior.

**Mitigation**

Accepted for the MVP. Sending single-word segments lowercased with the display case restored was implemented and reverted the same day: across the probe matrix the transformation fixed the transliteration shape for about four words (Destinations, Wishlist, Privacy, Toggle) but degraded about seven more frequent ones whose capitalized form translates correctly while the lowercase form truncates (Travel, Calendar, About, Checkout, Reports, Tutorials, Flights), making it net-negative. A transliteration-detection retry with the other case was considered and rejected: the retry can replace a harmless transliteration with a wrong-meaning translation (Toggle → «спотыкаться»), so no case rule wins without a dictionary or quality model. The residual mitigation is a better en→ru catalog model when one becomes available.

**Related documents:** `page-translation.md`, `bergamot.md`.

### R-27: Out-of-Order Document Hello May Restore a Previous Session

**Description**

The `translation.page.hello` registration replaces the tab's document session unconditionally
(`document-session-registry.ts`). If a delayed hello from a destroyed document A is processed
after the hello of its successor B, the registry returns to A until B re-registers. The static
path is confirmed, but the delivery ordering of messages from a destroyed document was never
reproduced in a real browser, so the defect itself is not proven.

**Impact**

A restored stale session would make subsequent requests from B fail with `stale` checks or let
internal flows pin the wrong identity until the next hello. Sessions self-heal on the next
registration, so the exposure is bounded.

**Mitigation**

Accepted for the MVP as a recorded race. A naive monotonic replacement rule (newest
`performance.timeOrigin` wins) was evaluated and rejected: a document restored from BFCache
re-registers with its original, older time origin and would permanently lose registration,
breaking the implemented BFCache resume. Resolving the race safely requires either a
background-assigned navigation generation delivered to the content script before any hello, or
a reproduced browser-level ordering test (delayed A/B/A) in real Chrome and Firefox.

**Related documents:** `page-translation.md`, `content.md`.

### R-28: Zstd Decoded Batches and Base64 Amplification Are Unmeasured

**Description**

Compressed input is fed to the decoder in 64 KiB pieces, but the decoded
output of one push accumulates in full and travels as a single message; on Chrome the
offscreen relay additionally base64-encodes the whole batch. The cumulative decoded size is
bounded per stream (`maxDecodedBytes` rejects decompression bombs), so the memory exposure is
a transient amplification peak — decoder buffers, staging copies, base64 strings, and the
decoded copy — proportional to one push's output, not the stream total.

**Impact**

A highly compressed model file could produce a multi-megabyte single-batch spike. The peak was
not measured, and the practical threshold depends on browser IPC and the model shapes in the
catalog.

**Mitigation**

Accepted for the MVP as recorded exposure. Bounding the per-push granularity requires a
protocol-level change (the relay would stream decoded chunks per push instead of one batch);
that change should follow measured browser memory profiles rather than precede them.

**Related documents:** `models.md`, `protocol.md`.

### R-29: Segmenter Token Scans Are Quadratic in the Worst Case

**Description**

Sentence and marker splitting re-scan the token stream per candidate point and per chunk
(`isValidSplitPoint`, `sliceTokens`, `countMarkers`, the final build), which approaches
O(points × tokens) on pathological pages (static analysis; no profile captured yet).

**Impact**

A large page with many split candidates could stall the main thread noticeably during
segmentation. Real-world impact is unmeasured.

**Mitigation**

Accepted for the MVP. The fix is indexing or prefix metadata over the token stream; it should
follow a profile on real large pages so the added complexity is justified by a measured hotspot.

**Related documents:** `page-translation.md`.

### R-30: Development-Tooling Dependency Advisories

**Description**

`pnpm audit` reports five advisories in the development dependency tree only
(`minimatch` moderate via the lint tooling and four `node-forge` advisories pulled through
`wxt`/`web-ext`); `pnpm audit --prod` reports none.

**Impact**

The advisories affect local build and packaging tooling, not the shipped extension runtime.
The exposure is a compromised local toolchain, which is bounded by the development environment.

**Mitigation**

Accepted for the MVP; the affected transitive versions should be updated together with the
next planned `wxt`/`web-ext` upgrade, verified against the build and packaging workflows.

**Related documents:** `license.md`, `compatibility.md`.

### R-33: The Pinned Bindings Expose No Word Alignment, so a Term Inside a Sentence Is Not Replaced

**Description**

The dictionary layer is meant to pin the wording a translation uses, including a term inside a
longer sentence. The pinned Bergamot v0.6.0 build cannot support that: its bindings hand back the
original text, the translated text and the per-sentence source and target ranges, and nothing
finer. This was established three ways — the response type the integration uses
(`src/engine/worker/bergamot-module.ts`), the export list of the shipped
`bergamot-translator.wasm`, which carries no alignment getter, and `bergamot.md` §16, which
records that the per-sentence byte ranges are the alignment data available in this build.
`dictionaries.md` §8 accordingly replaced its tag-alignment step with two application points, and
its clause about disabling replacement on a build that cannot align is the one in force.

**Impact**

A rule takes effect only where the mapping is unambiguous: the whole segment, which is answered
before the engine runs, or a whole sentence of a response whose ranges map one to one. A rule that
names a term inside a longer sentence is matched, prioritized and listed in the interface, and is
not written into the output. The user can therefore define a term and see the page keep the
model's wording for it — visible, stated in the interface, and never silently wrong in another way:
the layer never substitutes into translated text by searching for the term, which would break on
the case- and word-order differences R-31 and R-25 record. Two secondary constraints follow from
the same gap. The ranges the mapper works from are UTF-8 byte offsets while strings are addressed
by UTF-16 code units, so a range that is not converted can cut a character in half. And they address
the marker serialization for `html` segments, so rewriting from them can drop a reference marker and
make the renderer reject the whole segment — which is why marked segments are left alone until R-34
resolves.

**Mitigation**

Accepted for the MVP. The limit is expressed as a capability rather than as scattered conditions:
the active span mapper reports `canMapPartial`, the dictionary state carries it to the popup, and
the interface phrases its explanation from that value instead of hardcoding the current behavior.
Application stays fail-closed at every step — an unreadable rule set yields an empty snapshot, an
unusable range or an exception inside the layer yields the engine output unchanged, and a
dictionary failure never turns a page translation into an error. The mechanism that would lift the
limit is R-34.

**Related documents:** `dictionaries.md` §8, §13, `bergamot.md` §16, `page-translation.md`; R-18,
R-19, R-25, R-31, R-34, Q-10.

### R-34: The Mechanism for Applying Terminology Inside a Sentence Is Not Chosen

**Description**

Replacing a term inside a sentence needs a source-to-target range that the pinned build does not
provide. Three candidate mechanisms exist and none is selected:

| Candidate | Why it can work | What it costs |
|---|---|---|
| A synthetic inline tag carried through the `html` path | `bergamot.md` §16 describes the engine moving tag stacks onto the target sub-words with its own hard alignment and restoring the markup around translated words, which is the tag alignment `dictionaries.md` §8 assumed — as a property of the `html` path rather than as a separate getter | Needs a marker namespace of its own outside `data-glyphlet-ref`, or a raised `MARKER_BUDGET_PER_SEGMENT`; an added tag changes tokenization and can worsen the translation, an effect measured for the adjacent cases in R-31 and R-32; R-18 and Q-11 leave discontinuous and empty elements open |
| A different engine build that exposes alignment | The clean fix: a real range instead of an inference | Upstream-dependent; needs a build whose JavaScript bindings publish it, a capability profile check against the catalog, and a new integration fixture |
| A standalone word aligner over the pair | Independent of the Bergamot build | Adds an artifact to ship, a license question (`license.md` §8.1) and a runtime inside the sequential worker queue |

**Impact**

Until one is chosen and measured, dictionary coverage stops at sentence boundaries (R-33), and the
promise the feature makes to a user — "this term always reads this way" — holds only for whole
phrases. Choosing wrongly is expensive in both directions: a marker-based mechanism touches
segmentation, sanitization and the rendering path that R-18, R-23 and R-24 already constrain, and
an aligner changes the artifact and permission story of the release.

**Mitigation**

Not mitigated — tracked as the follow-up epic. The current layer is organized so that the decision
is cheap: the matcher, storage, protocol and interface do not know why a range is safe, a new
mechanism is a new span mapper selected in one place, match coordinates stay UTF-16 indices into the
source text, and `src/overlay/mapping.contract.test.ts` is a conformance suite any candidate must
pass before it becomes active — monotonicity, no overlaps, correct handling of surrogate pairs and
of gapped range lists, and determinism. A candidate must additionally be measured before it is
promised to users: range accuracy against the target term on a fixed corpus, translation quality and
the R-31 case-stability probe with the mechanism's markup present, per-segment latency and memory,
and the artifact size and license position it introduces.

**Related documents:** `dictionaries.md` §8, §12, `bergamot.md` §16, `license.md` §8.1; R-18, R-31,
R-33, Q-10, Q-13.

### R-36: Localized Interface Copy Drifts From the Source Catalog

**Description**

Glyphlet's own interface ships in seven locales (`docs/i18n.md`). Six of them are maintained by
translators working outside the build: a key can be added to the English catalog without the other
catalogs following, a plural form can be provided for the wrong categories, a placeholder can be
renamed or dropped, or an English sentence can be left in place while the rest of the file is
translated. All four are silent at runtime — the translator falls back to English, to `other`, or to
a template with a literal `{name}` in it — and no type can express "this locale's plural set
matches `Intl.PluralRules`" because the set differs per language.

**Impact**

A user on a non-English browser sees a partly English popup, a grammar error such as a Russian
`many` form after "3", or a sentence with an unresolved placeholder. None of these break a
translation, so they would survive a functional test and reach users. The failure is uneven: it
appears only in the locale the reviewer does not read.

**Mitigation**

Implemented as structural assertions rather than translation review. `catalogs.test.ts` and
`picker.test.ts` assert, per locale, that every key exists, that every plural message provides
exactly the categories `Intl.PluralRules(locale)` reports, that placeholders match the English
message, and that no full English sentence survives in a translated catalog;
`unused-keys.test.ts` fails when a key exists that no surface renders, so the translation surface
cannot grow dead entries. `react/jsx-no-literals` fails the build for a string literal in JSX text
and `accessible-names.test.ts` fails for one in an `aria-label`, `label`, `placeholder`, `title`, or
`alt` prop, so a new string cannot bypass the catalog. The protocol restricts the keys that may
cross a message boundary to an explicit list.

**Remaining risk**

Wording quality is not machine-verifiable. The tests catch structural drift, not an awkward or
wrong translation, and they cannot catch a string that is grammatically correct but means the wrong
thing. Reviewing a locale means reading it in a browser set to that language; the Settings
interface-language selector lets a reviewer switch locales without changing browser settings, but no
such review has been recorded. Locales are also not covered by a full live-browser workflow run: the
recorded Chromium and Firefox smoke runs used an English interface. The interface-language change
itself was exercised in Chromium MV3 on 2026-12-28 in English → German, Russian, French and Italian
(the splash, the swapped Settings panel and the confirmation in the island), which is layout and
mechanism coverage, not a translation review.

**Related documents:** `i18n.md` §8, §10, `ui/design-system.md` §4.1, `protocol.md` §6.8.

### R-37: Re-rendering the Interface Language Freezes the Popup

**Description**

Changing the interface language re-renders every localized string in the popup in one synchronous
commit: the catalogs are replaced, the provider swaps its translator, and every mounted component
redraws. Measured in Chromium MV3 (2026-12-28), that commit and the browser work queued with it block
the main thread for roughly 0.15–0.7 s depending on machine load, and the popup shows nothing while
it runs.

**Impact**

Without a cover the user sees the old copy freeze mid-interaction and then snap to the new language,
which reads as a hang rather than as a deliberate change. The popup is a 420 × 440 surface, so a
stalled frame is the whole visible window.

**Mitigation**

The full-shell splash is committed before the swap and the locale is stored only after that commit
has painted, so the blocking commit runs behind a painted overlay; the splash then fades only after
the re-rendered interface has itself painted (`popup/App.tsx`). The splash uses an indeterminate bar
because the freeze length is not known in advance. A finished change is confirmed in the progress
island, which is the state that tells the user the switch took effect.

**Remaining risk**

The freeze is hidden, not removed, and it grows with the number of mounted components. Verified in
Chromium MV3 only; Firefox is covered by unit tests, not by a live timing run. The measurement came
from ad-hoc Playwright instrumentation outside the repository, so it is not a repeatable benchmark.

**Related documents:** `i18n.md` §3, `ui/mockup-spec.md` §6, `ui/design-system.md` §4.1, §6.10.

## 5. Unresolved Architectural Questions

The following questions require additional investigation or implementation-level validation.

| ID | Question | Related documents | Priority |
|---|---|---|---|
| Q-01 | Configured targets are Chrome 127+ and Firefox Desktop 149+ (`wxt.config.ts`). The minimum-version decision is resolved; exact minimum-version browser validation remains a release check. | `compatibility.md` | High |
| Q-02 | ~~Which exact Bergamot JS/WASM build and API revision will be used?~~ Resolved (2026-11-01): Bergamot Translator v0.6.0 from Remote Settings `translations-wasm-v2` paired with the mozilla-central glue; see `bergamot.md` §14. | `bergamot.md`, `license.md` | High |
| Q-03 | What are the actual memory requirements for supported models and pivot routes? | `bergamot.md`, `models.md` | High |
| Q-04 | ~~Which DOMPurify configuration will preserve only the generated element-reference marker while rejecting source attributes?~~ Resolved (2026-11-09): DOMPurify 3.4.17 with an empty attribute allowlist and the `uponSanitizeAttribute` `forceKeepAttr` hook retains only the generated marker for allowlisted tags whose value is in the current segment registry (`security.md` §4.2). | `security.md`, `page-translation.md` | High |
| Q-05 | ~~Which model sources, revisions, and integrity verification rules will be included in the initial catalog?~~ Resolved (2026-11-02): the source is Mozilla Remote Settings `translations-models-v2` (official attachment CDN); the catalog is an auto-generated snapshot of every model compatible with the pinned runtime (`models.md` §2.5) — selection is by capability checks (executed publication-version profiles, weight-format/GEMM mapping, file-set and role rules, digests) and the desktop publication-filter policy, not by a language, architecture, or version list. New upstream models reach users with a catalog regeneration shipped in an extension update. Per-artifact integrity is verified by decompressed SHA-256 from the records; each supported compatibility profile (3.0 shared-vocab base-memory, 3.0 tiny, 3.0 split-vocab, 3.1, base) is verified by a real integration fixture rather than per language pair. | `models.md`, `license.md` | High |
| Q-06 | ~~What is the exact lifecycle strategy for EngineHost in Firefox?~~ Resolved (2026-11-01): EngineHost and the Worker run in-process in the background Event Page context, created lazily on the first engine operation; no state survives context termination and the next context start rebuilds everything (`bergamot.md` §15.6). | `compatibility.md`, `bergamot.md` | High |
| Q-07 | Will Shadow DOM and iframe translation be supported, and under which restrictions? | `compatibility.md`, `page-translation.md` | Medium |
| Q-08 | What batch size and queue limits provide acceptable performance? | `bergamot.md`, `page-translation.md` | Medium |
| Q-09 | Which language detection approach will be used when explicit language metadata is missing? | `page-translation.md` | Medium |
| Q-10 | What are the final dictionary matching and conflict resolution rules? Deterministic matching and conflict resolution are implemented and tested (`dictionaries.md` §6, §13): position, then longest match, then user over built-in, then entry priority, then entry ID, with losers reported as conflicts. What stays open is application inside a sentence, which the pinned bindings cannot map — R-33, with the mechanism choice in R-34. | `dictionaries.md` §6, §8, §13, R-33 | Medium |
| Q-11 | ~~Does the pinned Bergamot build preserve generated reference markers and produce safe one-to-one mappings for nested formatting and links?~~ Resolved (2026-11-09) for the verified scenarios: the pinned v0.6.0 build keeps the `data-glyphlet-ref` marker exactly once with the source tag and nesting for a link and for nested formatting in HTML mode; ambiguous outputs are rejected by the renderer, and R-18 remains open for broader alignment cases. | `bergamot.md`, `page-translation.md` | High |
| Q-12 | ~~When and how does the popup gain System/Light/Dark theme switching?~~ Resolved (2026-11-18): the Settings section stores a `settings:theme` preference (`system`/`light`/`dark`); the resolved theme is applied as a `data-theme` attribute on the popup document and a token-remapping block in `tokens.css` flips the light content-region tokens (cards, chips, popovers, option states, semantic status colors) onto the dark primitives, while the dark header region stays dark in every theme. `system` follows `prefers-color-scheme` through a listener that is active only while the preference is selected. Verified live in Chrome MV3 (navigation, dark/light/system switching incl. an emulated color-scheme change, persisted preference, `mockup-spec.md` §6). | `mockup-spec.md` §6, `design-system.md` §3.3, §8 | Medium |

| Q-13 | Which phrases the shipped built-in `en → ru` set contains, and with which wording. The mechanism is verified; the content is an editorial decision — the pilot is authored in-repo (`src/overlay/builtin/en-ru.ui-phrases.json`, CC0, glyphlet-authored) and starts from the cases measured in `docs/benchmarks/`, but the selection and the translation of each entry need a review the code cannot make. | `dictionaries.md` §4, `license.md` §8.1 | Medium |

An unresolved question does not necessarily block the MVP. Its priority indicates when it must be answered to avoid architectural rework or release risks.

## 6. Existing Architectural Decisions and Trade-offs

The following decisions are already reflected in the technical specifications. They should be treated as current design constraints unless new evidence justifies reconsideration.

| Area | Current decision | Main trade-off | Reference |
|---|---|---|---|
| Page translation | One Translated user-facing mode; constrained inline markup is handled through Bergamot HTML processing and strict DOM validation | Ineligible or ambiguous segments remain unchanged; no second copy is displayed | `page-translation.md` |
| Translated rendering | Supports plain text and approved inline elements when source-node mapping is unambiguous | Broader coverage depends on imperfect engine alignment and conflict-aware restoration | `page-translation.md` |
| Translation execution | Bergamot runs in a Worker | Adds messaging and lifecycle complexity but isolates WASM from DOM operations | `bergamot.md` |
| Translation concurrency | One sequential queue per Worker; up to two Workers in a lazily grown pool behind `EngineHost` in Chromium | Parallelism costs a second 234 MB heap reservation and duplicates loaded models instead of requiring unverified WASM threads | `bergamot.md` §3.3, §15.8 |
| Model storage | IndexedDB for binary files | Requires quota and transaction handling but supports persistent storage | `models.md` |
| Model updates | Staging-and-commit | Requires temporary storage but protects existing model revisions | `models.md` |
| Long-running operations | Persistent operation metadata with `operationId` | Adds state management complexity but supports recovery after context restart | `protocol.md` |
| Model downloads | Resumability is not guaranteed in the MVP | Simpler implementation but interrupted downloads may need to restart | `models.md` |
| Translation results | Revalidate source state before applying results | Adds validation work but prevents stale updates | `page-translation.md` |
| Terminology application | Two application points around the engine: an exact whole segment is answered before it runs, a fully covered sentence is rewritten after it runs | Coverage stops at sentence boundaries until an alignment mechanism is chosen (R-33, R-34); no substitution is ever made by searching the finished translation | `dictionaries.md` §8 |
| Terminology storage | A dedicated IndexedDB database, separate from the model database | One more database to open and version, but a dictionary migration failure cannot take model loading down with it | `dictionaries.md` §10, `architecture.md` §11 |

## 7. Validation Strategy

Risks should be validated through implementation tests and representative browser scenarios rather than documentation review alone.

The following validation areas are particularly important before a stable release:

**Runtime and browser compatibility**
- Chrome and Firefox initialization.
- Background context termination and recovery.
- Worker crashes and recreation.
- Browser-specific permission behavior.

**Memory and performance**
- Model loading and unloading.
- Peak memory during direct and pivot translation.
- Large-page translation.
- Multiple tabs and concurrent requests.
- Queue cancellation and backpressure.

**DOM reliability**
- Dynamic content updates.
- SPA navigation.
- Translation and restoration cycles.
- User modifications during Translated mode.
- Mixed-language content and nested inline elements.

**Model lifecycle**
- Download interruption.
- Checksum verification.
- Storage quota failures.
- Update rollback.
- Operation recovery after restart.

**Security**
- Malformed translation output.
- XSS payloads.
- Dangerous HTML attributes and URL schemes.
- Verification of outbound network requests.
- Manifest permission review.

## 8. Review and Maintenance

This document should be updated when:
- A previously unresolved architectural question is answered.
- A risk is identified during implementation or testing.
- A mitigation strategy is implemented or found insufficient.
- Browser support requirements change.
- A dependency, runtime, or model distribution strategy changes.

Risk status should reflect implementation evidence, not merely the existence of a proposed mitigation.

A risk may be marked as mitigated only after the relevant behavior has been implemented and validated. Accepted MVP limitations must remain visible until they are resolved or explicitly carried into a later release.


### Automatic popup proposals and coordinator lifetime (2026-12-16)

Automatic offers now require Chrome 127+ or Firefox Desktop 149+. Opening can still be rejected by the browser (focus changes or other browser panels). An attempted offer is recorded once per origin in `storage.session`, so rejection never produces a retry loop; manual translation remains available. No window is focused or tab activated by the extension. Existing popups are not interrupted.

The nonvisual page coordinator keeps translation intent across popup closure and queries persistent download operations after background restarts. Real unload or a SPA navigation invalidates pending starts; page translation's established identity and generation checks remain mandatory. A revoked-permission teardown that cannot restore everything retains the document session and runtime so another Restore can be attempted. Language detection remains declared-metadata-only. The existing delayed-hello race R-27 remains unresolved.

Validation (2026-12-16): live Chromium passed automatic popup opening without a click, real `en→ru` resource download, closing the popup while downloading, translated DOM, reopened actual popup controls and restoring original text. Firefox Desktop 159 passed automatic popup opening and real `en→ru` translation/restoration through the same controls protocol from a temporary extension tab; Firefox popup-card click interaction and Chrome 127/Firefox 149 specifically remain unverified.


### Automatic page translation across a site (2026-12-16)

A manual translation stores the accepted pair per exact origin in `storage.local` (`page:autoTranslateSites`), and later documents of that origin auto-start when their declared `lang` resolves to the remembered source. The trigger reads only declared metadata and the runtime starts after the coordinator's transport is up; a wrong or ambiguous declaration leaves the page original rather than translating with a mismatched pair. Opting out stores a `null` entry that a later manual translate deliberately does not clear. Hidden tabs defer their start to the first activation, so a session restore with many tabs does not queue translations at once. Concurrent background and content writes to the same key remain last-writer-wins across contexts (`page-preferences-store.ts`); the shared serialized chain covers only one context.

Validation: unit coverage for parser, pair resolution, preference store, wire schema, coordinator auto-start/opt-out/visibility deferral and the switch; live browser smoke pending.

Review follow-up: coordinator revisions prevent older preference completions and failure rollbacks from overriding newer user intent. A pending opt-out blocks new manual preference saves, and successful enabling synchronizes the selected runtime pair. Regression tests cover delayed manual saves, competing enables, pending opt-out and storage failure; cross-context writes retain the limitation above.

## R-35. Iframe document churn and background recovery

Implemented mitigation (2026-12-15): one tab command generation, browser document identity where available, random runtime sessions, navigation epochs on fallback browsers, serialized tab commands and local controller epochs immediately before rendering. Document enumeration and injection are separate; failures of inaccessible frames do not stop the tab. Progress is a weighted sum of current participant snapshots, and four-call admission bounds simultaneous page translation operations before the unchanged worker queues.

Review follow-up (2026-12-16): child-navigation removal is persisted before asynchronous cleanup. Integration tests restart the coordinator before replacement registration, with and without browser document IDs, and verify one automatic translation. Unexplained runtime replacement is kept separate from a proven navigation and requires explicit retry. Sync notifications arriving during reconciliation are retained via a pending flag; each task is bounded to two passes with a delayed follow-up for continued churn. Tab transport target validation now preserves `documentId` through both transport and channel creation, preventing stale frame snapshots from reaching replacement documents through frame-only addressing. Tests cover a stale frame snapshot, notifications during the second pass, cancellation, and registration/navigation races with and without document IDs.

Remaining limits: `storage.session` recovery is best effort and does not survive all browser restarts. A lost runtime is not silently reconstructed over translated DOM; known missing state is error/partial and requires explicit retry. Restoring an existing but inaccessible participant is partial. A tab may change while enumeration/injection is running; session and generation checks reject stale commands instead of assuming an enumeration snapshot is atomic. A local cancellation cannot interrupt a synchronous Bergamot call already executing, so its late result must remain invalidated.

Verified with real en→es translation on unpacked Chromium and Firefox 159: same-origin, cross-origin, `srcdoc`, `about:blank`, dynamic child joins and restoration. Automated coverage includes 50 documents, a 1200-segment child, navigation/frame-id reuse, recovery without replay and cancellation/restoration races. Manual Firefox 142, BFCache and permission-revocation matrices remain unverified. Q-07 is resolved for accessible iframe documents only; Shadow DOM remains deferred.

Popup integration (2026-12-16): the top-frame coordinator reads aggregate tab state and awaits tab-wide cancellation/restoration. Child teardown retains session/generation checks. Combined popup/iframe behavior is covered by automated checks; a live browser smoke of the combined flow remains pending.

### Development tooling compatibility (2026-12-16)

TypeScript 7.0 provides the `tsc` executable but not the compiler API required by `typescript-eslint` 8.72.2. The supported side-by-side arrangement uses `@typescript/native` as an alias for `typescript` 7.0.2 and `typescript` as an alias for `@typescript/typescript6` 6.0.2. The latter re-exports the TypeScript 6 compiler API; it does not replace the native type checker. See Microsoft's [migration guidance](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0).

ESLint 10 is deferred: `eslint-plugin-react` 7.37.5 declares support through ESLint 9 and crashes in `react/display-name` on the removed `context.getFilename()` API. Keep ESLint and `@eslint/js` on major 9 until the React plugin supports the new rule APIs. Do not suppress React lint rules to force the upgrade.

Validation: frozen-lockfile installation, peer dependency checks, native TypeScript 7 compilation, lint, all 138 test files (2064 tests) including real Bergamot integration, and Chrome/Firefox MV3 production builds passed. Lint retains one existing hook-cleanup warning in `LanguagePicker.tsx`. These toolchain checks do not establish live browser behavior.
