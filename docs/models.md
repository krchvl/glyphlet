# Model Catalog, Routing, and Storage

## 1. Purpose and Scope

This document describes how Glyphlet manages translation models: catalog metadata, versioning, compatibility, routing, distribution, downloads, storage, integrity verification, and deletion.

Bergamot model binaries are not bundled with the extension by default. Missing resources download when the user first requests a translation that needs them. The popup manages installed and downloading pairs and offers an explicit Add models action that downloads the models of a chosen pair before its first translation.

### 1.1. Component Responsibilities

| Component | Responsibility |
|---|---|
| Model Catalog | Model, file, version, compatibility, and license metadata |
| ModelManager | Model lifecycle and operation coordination |
| RoutePlanner | Direct and pivot route selection |
| DownloadManager | File downloads, progress, cancellation, and network errors |
| ModelRepository | Model files and installed model metadata |
| OperationRepository | Persistent state of long-running operations, as defined in `protocol.md` |
| EngineHost | Engine lifecycle and runtime model handoff |
| Bergamot Worker | Model instances and WASM memory management |

ModelManager owns model state in persistent storage but does not manage Bergamot's internal objects. Bergamot Worker manages loaded model instances but is not the source of truth for files stored in IndexedDB.

### 1.2. Separate Availability States

Three independent states must be distinguished:

1. **Catalog availability** — the model is listed in the catalog and compatible with the application.
2. **Storage availability** — all required model files are installed and verified.
3. **Runtime availability** — the model instance is loaded into WASM memory and ready for use.

A catalog entry does not imply that a model is installed. An installed model is not necessarily loaded into the runtime.

## 2. Model Catalog

### 2.1. Purpose and Location

The Model Catalog contains metadata for models supported by Glyphlet.

It describes:

- model identifiers and language directions;
- revisions and compatibility requirements;
- required files, their sizes, and checksums;
- download sources;
- license information.

For the MVP, the catalog is a versioned JSON file bundled with the extension. This keeps compatibility and metadata trust under the extension release process. Adding models or changing the available language pairs requires an extension update.

A remote catalog may be introduced later, but it will require a separate metadata authenticity and integrity mechanism.

### 2.2. Catalog Entry Structure

The implemented structure is defined in `src/models/types.ts`. The top level carries:

```json
{
  "schemaVersion": 1,
  "catalogPolicyVersion": "1",
  "catalogVersion": "1791321468867",
  "catalogDigest": "aabf…",
  "provenance": {
    "bucket": "main",
    "collection": "translations-models-v2",
    "attachmentBaseUrl": "https://firefox-settings-attachments.cdn.mozilla.net/"
  },
  "models": []
}
```

- `catalogVersion` is the Remote Settings changeset timestamp: it identifies the upstream snapshot the catalog was generated from, not the result of the generation itself.
- `catalogPolicyVersion` is bumped whenever the generation policy (selection, filters, compatibility mapping) changes.
- `catalogDigest` is the SHA-256 of the canonical serialization of `{ schemaVersion, catalogPolicyVersion, models }`. It is recomputed and verified every time the catalog is loaded; a mismatch invalidates the catalog. Canonical serialization sorts object keys by Unicode code units (independent of the locale/ICU environment), keeps the fixed model/file/source ordering, and hashes the UTF-8 encoding.

Each model entry:

```json
{
  "id": "en-de",
  "revision": "…64 hex chars…",
  "name": "English to German",
  "sourceLanguage": "en",
  "targetLanguage": "de",
  "architecture": "base-memory",
  "upstreamVersion": "3.0",
  "runtimeCompatibility": {
    "modelFormatVersion": "3.0"
  },
  "files": [
    {
      "id": "model.ende.intgemm.alphas.bin",
      "role": "model",
      "sizeBytes": 31561787,
      "sha256": "…decompressed…",
      "sources": [
        {
          "provider": "mozilla",
          "url": "https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-models-v2/….zst",
          "sizeBytes": 22085725,
          "sha256": "…compressed…",
          "encoding": "zstd"
        }
      ],
      "provenance": {
        "recordId": "4e0e076d-…",
        "lastModified": 1758912286082
      }
    }
  ],
  "license": {
    "spdxId": "MPL-2.0",
    "url": "https://www.mozilla.org/MPL/2.0/"
  }
}
```

`sizeBytes` and `sha256` on the file entry describe the decompressed artifact (the bytes installed and handed to the runtime); `sizeBytes` and `sha256` on a source describe that source's downloadable artifact. `encoding` is per source so a future mirror may package the same decompressed file differently; the schema admits only the encodings the downloader decodes (`zstd`, `identity`), so a schema-valid catalog cannot describe an unreadable source. `bergamotApiVersion` was dropped from `runtimeCompatibility`: Remote Settings records do not carry such a version, and pretending otherwise would imply a machine check that does not exist.

### 2.3. Model Metadata

The main model fields are:

| Field | Purpose |
|---|---|
| `id` | Stable model identifier (`sourceLanguage-targetLanguage`) |
| `revision` | Immutable identity of the model configuration (see below) |
| `name` | Display name |
| `sourceLanguage` | Source language |
| `targetLanguage` | Target language |
| `architecture` | Model variant |
| `upstreamVersion` | Mozilla publication version, kept as provenance |
| `runtimeCompatibility` | Model format version and the `gemmPrecision` the loader must configure |
| `files` | Required files and their metadata |
| `license` | License and terms URL |

Each file entry defines:

- a unique `id` within the model;
- `role`, describing the file's purpose;
- `sizeBytes`, the decompressed file size;
- `sha256`, the decompressed checksum;
- one or more allowed download sources in priority order;
- `provenance` with the Remote Settings record id and `last_modified` for audit.

The `revision` is the SHA-256 of the model identity manifest: `{ id, sourceLanguage, targetLanguage, architecture, modelFormatVersion, gemmPrecision, files: [{ role, sha256 }] }`. It covers every piece of metadata that changes how the runtime interprets the model, so a changed architecture or format version produces a new revision even when the file bytes are unchanged. Upstream publication metadata, download URLs, and source encoding are excluded on purpose: they do not alter the installed artifact or its interpretation. The revision is what `isModelInstalled({ modelId, revision })` must be checked against — an installation of an older revision does not satisfy the current catalog.

Additional parameters, such as memory alignment requirements, are not stored in the catalog: alignments are derived from the file role per the pinned engine documentation (`bergamot.md` §14.2).

### 2.4. Model File Structure

A Bergamot model may consist of multiple files. Depending on the artifact set, these may include model weights, a shortlist, vocabularies, and other supporting artifacts.

The catalog describes the actual file set of each model. It must not assume a fixed number of files or an identical structure across all model architectures.

If multiple models genuinely share a physical artifact, the storage layer may support shared file references. This is an implementation capability, not an assumption that the initial Mozilla model set necessarily contains shared files.

### 2.5. Catalog Generation Policy

The catalog is generated by `scripts/model-catalog/fetch-model-catalog.mjs` from Mozilla Remote Settings and committed as `src/models/catalog.json`. The builder (`scripts/model-catalog/builder.mjs`) is a validator and assembler, not a JSON mapper, because Remote Settings stores one record per file, not per model.

Snapshot freshness: the collection timestamp is read from the monitor changes collection, then the full changeset is requested with `_expected` set to that timestamp (cache busting — it is not a content version and must not be substituted with the current time), without `_since`, and with an identifying `User-Agent`. Tombstoned records (`deleted: true`) are excluded.

Grouping: eligible records are grouped by `(sourceLanguage, targetLanguage, architecture, version, filter_expression)`. A group must contain no duplicate roles, no duplicate file ids, and must form a complete model: `model` and `lex` plus either a shared `vocab` or both `srcvocab` and `trgvocab`. Attachment metadata (`mimetype: application/zstd`, relative `location`, `hash`, `size`) and the decompressed digests are validated for every record. The record-level `schema` field is a Kinto stamp that differs between records of one model group in live data; it is checked for structural sanity per record and never copied into the catalog, because it participates neither in model identity nor in compatibility.

Compatibility target rule: Glyphlet discovers models from Mozilla Remote Settings automatically and includes in the catalog every model that is compatible with the current Bergamot build and the extension's target environment. Supported directions, architectures, and versions are not set by hand; they are the result of compatibility checks. Compatibility is described by the capabilities of the pinned build (`ENGINE_COMPATIBILITY` in the builder), not by lists of approved model names, languages, or architectures.

Policies applied before grouping:

- `filter_expression` — Mozilla gates model distribution with JEXL expressions over Firefox's environment (platform, channel). Glyphlet is a desktop extension, so it interprets publication filters for its own environment through a small explicit interpreter: recognized shapes map to a decision for a desktop Chrome/Firefox extension (`env.appinfo.OS == 'Android'` → not applicable, `env.appinfo.OS != 'Android'` → applicable, empty → applicable). Unrecognized expressions are excluded with an explicit logged disposition (`--list` shows them as not recognized) rather than silently included or dropped. A missing or `null` expression is not equivalent to an allowed empty one. Records with different expressions are never merged into one model.
- Publication versions — `record.version` is Mozilla's publication version. The engine descriptor lists the versions actually executed against the pinned runtime via integration fixtures (currently 3.0 and 3.1); a version without an executed profile is excluded with a warning, never silently approved.
- Weight formats — the descriptor maps weight filename formats to the Bergamot `gemm-precision` the model config must use and records whether that profile has been executed. A format without an executable fixture is excluded (not banned permanently); a filename matching no known format is a generation error. The per-model precision is stored in the catalog entry so the loader can build the correct config.
- Roles — `qualityModel` records are known but not supported by the worker contract and are skipped with a warning; an unknown role is a generation error. Nothing enters the catalog silently.
- Architectures — there is no architecture whitelist. Every architecture that passes the structural and profile gates is compatible; the architecture preference only orders compatible variants of one direction (`base-memory` > `base` > `tiny`, a quality choice), and the newest verified publication version wins within one architecture. Skipped variants are logged. Exactly one entry per directional pair is kept (§3.1). `--list` remains the pre-generation audit of the live collection.

Catalog contents policy: the source of models is Mozilla Remote Settings; the catalog is an automatically generated snapshot of all compatible models; selection is by technical compatibility with the pinned Bergamot build, not by a predefined language set; weights load directly from the Mozilla sources; the set of available languages is bounded by the catalog, not by code. Compatibility profiles — publication version × weight format × file structure × architecture — are verified by real integration fixtures rather than by one fixture per language pair; `engine-artifacts.lock.json` pins the runtime artifacts and these fixtures, and never defines which models may be used. Two consequences are accepted for the MVP: a newly published upstream model reaches users only after a catalog regeneration shipped with an extension update — remote catalog refresh is future work (§2.1) — and pivot routes are executed by the TranslationService as two sequential single-model worker calls (§4.4), so a route's two models must both remain available for the duration of the operation.

Determinism: output is canonically serialized (sorted keys, fixed ordering), so regenerating from the same snapshot and policy is byte-identical; `catalogDigest` covers both the models and the policy version. The Node builder and the TypeScript runtime digest implementations are cross-checked by tests.

Licensing: Remote Settings records do not carry license metadata. MPL-2.0 for the released gen 3.x weights was confirmed by Mozilla maintainers (`mozilla/translations` README; documentation fix PR #1454), and the catalog stores the license text URL. Review remains a per-model obligation when extending the catalog.

## 3. Model Identity and Versioning

### 3.1. Directional Model Identity

Each catalog entry represents one translation direction. For example, `en-de` and `de-en` are separate models. The availability of one direction does not imply that the reverse direction is available.

### 3.2. Immutable Revisions

A `revision` identifies a specific set of model files and configuration.

Once published, a revision is immutable. Any change to a required file must result in a new revision. Replacing file contents under an existing revision is not allowed.

### 3.3. Compatibility Versions

The following versions must be distinguished:

- `schemaVersion` — catalog schema version;
- `modelFormatVersion` — model file format version;
- `bergamotApiVersion` — compatible runtime/API version.

The extension version and model revision do not need to match.

After an extension update, ModelManager checks installed models against the new runtime. Incompatible models are excluded from available routes until updated or reinstalled.

Compatibility must not be inferred solely from the language pair or architecture name.

## 4. Model Routing

### 4.1. Routing Graph

RoutePlanner builds a directed graph:

- vertices represent languages;
- edges represent available models;
- edge direction represents the translation direction.

For example, the availability of `en-de` and `en-fr` does not imply the availability of `de-en` or `de-fr`.

### 4.2. Direct Route

If a compatible model exists for the requested source and target languages, RoutePlanner selects the direct route. A direct route takes priority over a route through an intermediate language.

### 4.3. Pivot Route

If no direct model exists, RoutePlanner may select a route through an intermediate language, such as `de → en → fr`.

This requires two models: `de-en` and `en-fr`.

The MVP supports at most one intermediate language, meaning no more than two sequential models. A pivot route is eligible only when both models exist in the catalog and are compatible with the runtime.

Bergamot must not be assumed to perform pivot translation automatically. The pinned build does expose `translateViaPivoting`, but the spike (issue #60, `technical-risks.md` R-11) showed that it returns neither the intermediate text nor per-leg error attribution, which the dictionary layer and cancellation require. Glyphlet therefore runs two sequential `translate` calls with one model each; the worker contract still accepts exactly one model id per request.

### 4.4. Route Selection and Model Availability

Route resolution is layered so that catalog support, storage availability, and runtime loading remain independent states (§1.2):

- The catalog-level resolver (`resolveRouteCandidates`) considers whether a route exists in the catalog and passes the runtime compatibility filter. It does not consult installation state and does not download models; it returns ordered candidates (direct first, pivots in a deterministic order) with the models in execution order. The catalog answers a repeated pair from a per-pair cache, because the catalog is frozen while it is loaded and the page path asks for the same pair once per segment.
- The availability layer (`selectInstalledRoute`) picks the first candidate whose models are all installed at exactly the catalog revision, with all files verified. Returning no installed route is not the same as an unsupported pair: the direction is supported but requires a download. ModelManager checks the returned models' availability and initiates downloads when necessary.

A `pivot` candidate is executable: the TranslationService loads both models, holds their usage leases for the whole operation, translates the source with the first model, applies that leg's dictionary to the intermediate text, translates the intermediate with the second model, and only then publishes the final text. Each worker request carries exactly one `modelIds` entry. A partial load releases the lease and leaves already loaded models in place; it never deletes artifacts.

The catalog exposes two pair lists with distinct meanings. `listSupportedPairs` answers whether a structurally valid route exists. `listExecutablePairs` answers whether the current runtime can execute at least one such route; with pivot execution implemented the two sets are currently equal, but callers and tests must not assume that equality when a runtime capability narrows execution. Pair statuses are computed per candidate: a direct route is preferred, a pivot is selected only when both of its models are ready, and the size fields sum the selected route rather than mixing candidates.

If neither a direct nor a pivot route is available for a pair, the resolver reports the pair as unsupported, and Glyphlet reports that the requested language pair is not currently supported.

### 4.5. Language Normalization and Identity Pairs

Requested language tags are resolved to catalog languages by an explicit policy implemented in `src/models/language.ts`:

1. Canonicalize the BCP 47 tag (Unicode-canonical form, lowercased for comparison). Malformed tags resolve to nothing instead of raising errors.
2. Exact match against the catalog's language set.
3. Fallback to the primary subtag, but only when that primary language itself exists in the catalog (`pt-BR` resolves to `pt`; `zh-Hans` does not resolve when the catalog only contains `zh-Hant`).

Canonicalization and catalog matching are separate operations; variants are never treated as interchangeable outside this explicit resolution. The resolved language pair is what downstream consumers (dictionary selection, caching keys) must use. Resolving a locale to the same language as the target (`en-US` → `en`, target `en`) is an identity pair: no model lookup happens and no translation is performed.

## 5. Model Distribution and Sources

### 5.1. Distribution Strategy

Models are not included in the extension package by default. The catalog ships with Glyphlet, while model artifacts are distributed separately.

The architecture allows bundled models in the future, but the initial MVP strategy uses remote models.

### 5.2. Mozilla as Upstream

The Mozilla Firefox Translations ecosystem is the primary upstream for model metadata and artifacts.

The default file source is the official Mozilla-hosted Google Cloud Storage (GCS) storage. The artifact provider and hosting infrastructure must be distinguished: Mozilla is the upstream provider; GCS is the storage infrastructure.

Glyphlet must not treat an arbitrary GCS bucket as an official Mozilla source. Exact URLs and metadata structures must be verified against the current Mozilla registry and repositories.

### 5.3. Glyphlet Mirror

A Glyphlet-managed mirror may be introduced in GCS or another CDN in the future.

The mirror is a fallback source, not an independent model provider. It must contain exact copies of approved upstream artifacts.

Each mirrored file must be checked for:

- matching `modelId` and `revision`;
- expected file size;
- SHA-256 checksum;
- synchronization with upstream;
- URL availability and correctness.

Fallback to a mirror is allowed only within the same trusted metadata and checksums. A different file must never be accepted merely because the primary source is unavailable.

A Glyphlet-managed mirror is not required for the MVP.

### 5.4. Download Source Resolution

The catalog may define multiple sources for each file, in priority order:

1. Official Mozilla source.
2. Verified Glyphlet mirror, if configured.

DownloadManager may try another allowed source after a temporary network failure. A file that fails size or SHA-256 verification must never be accepted from another source without complete verification.

All URLs are defined by the catalog. Arbitrary user- or server-provided URLs are not accepted. Downloads must use HTTPS.

Download domains must be aligned with `compatibility.md` and the extension's permissions. CORS, URL availability, and request behavior must be verified separately in Chrome and Firefox.

The official attachment CDN applies client filtering: requests with a Chrome User-Agent are answered with `406 Not Acceptable`, while Firefox clients receive the file (verified 2026-11-06, `technical-risks.md` R-17). For Chrome the extension rewrites the `User-Agent` for this single domain through a scoped declarativeNetRequest rule (`wxt.config.ts`, `public/rules/mozilla-cdn-ua.json`); the rewrite is verified end-to-end against the live CDN with byte-exact digests. If Mozilla blocks the rewrite, Chrome downloads fail explicitly at the source — no staging data or installation is left behind — and the documented fallback is a configured, verified Glyphlet mirror serving exact upstream copies under the same catalog checksums.

### 5.5. Licensing

Licensing must be checked separately for every model and distributed file. The catalog stores an SPDX identifier when available, a license URL, and attribution requirements.

The Bergamot license does not automatically determine the license of the models. Distribution and usage terms must be reviewed before a model is added to the catalog.

## 6. User Model Management

### 6.1. Popup Model Library

The extension popup provides a model management section.

The implemented Models section presents installed, loaded, and downloading language pairs as cards. Users can inspect installed size and download date, cancel an active pair download, and delete a pair's model installations with one action. This may remove a model also used by other routes; those routes can download it again when next translated. A pivot pair names its intermediate language.

Supported directions and expected download sizes are shown by the searchable language pickers. The Models section's Add models button opens a dialog with the same pair pickers, with both languages preselected from the Defaults in Settings when they are available (the source stays empty when it equals the target), and downloads the missing models of the chosen executable pair; models already installed are skipped and reported as an error in the progress island, and the running download shows in the shared popup progress island with the pair and determinate progress. The pair list stays model-agnostic and shows download status, while progress belongs to the active translation view; the selected pair's detail panel is the deliberate diagnostics surface that shows its catalog metadata, file list and download sources.

### 6.2. On-Demand Model Download

When a user requests a translation and the required models are not installed, Glyphlet checks route availability and starts downloading the missing resources. The translation request is the user action that authorizes this download; there is no separate confirmation dialog. Selecting a language alone never starts a download.

Translation starts after all required models have been downloaded, verified, and installed successfully.

If a required model is already installed, it is reused without another download. Page and typed-text consumers attach to the established model-operation flow so downloads can outlive the popup and status can be recovered after reopening.

### 6.3. Single Download Pipeline

Page and typed-text downloads use the same ModelManager and DownloadManager implementation. Separate download or installation pipelines must not be created for different UI entry points.

ModelManager prevents duplicate concurrent downloads of the same model revision. A repeated request may attach to an operation that is already in progress.

## 7. Persistent Storage

### 7.1. Storage Technology

IndexedDB stores model files, installation metadata, and temporary download data.

`storage.local` is reserved for settings and small user preferences, not large binary artifacts.

| Storage | Contents |
|---|---|
| `storage.local` | Settings and small preferences |
| IndexedDB | Model files, installations, staging data, and download chunks |
| OperationRepository | Persistent state of long-running operations |
| WASM linear memory | Loaded model instances and engine data |

OperationRepository is defined in `protocol.md`. It may share the physical IndexedDB database with ModelRepository while remaining a separate logical component.

Cache Storage is not used as the primary model storage in the MVP.

### 7.2. Proposed IndexedDB Structure

Logical structure:

```text
glyphlet-models
│
├── modelFiles
│   ├── modelId
│   ├── revision
│   ├── fileId
│   ├── Blob or chunk references
│   ├── sizeBytes
│   └── sha256
│
├── modelInstallations
│   ├── modelId
│   ├── revision
│   ├── source
│   ├── installedAt
│   ├── fileReferences
│   └── status
│
└── modelStagingChunks
    ├── operationId
    ├── modelId
    ├── revision
    ├── fileId
    ├── chunkIndex
    └── chunkData
```

This is a logical data model. Concrete object stores, indexes, and transaction boundaries are implementation decisions.

The implemented schema (single database `glyphlet-models`, version 1, shared by ModelRepository and OperationRepository):

- `modelFiles`, key path `sha256` — `{ sha256, sizeBytes, data: Blob }`. Files are content-addressed, which gives shared files (§7.6) reference-based deduplication.
- `modelInstallations`, key path `modelId` — `{ modelId, revision, installedAt, fileReferences: [{ fileId, role, sha256, sizeBytes, source }], status }`. One record per model; `status` is `installed` or `corrupted`.
- `modelStagingChunks`, key path `[operationId, fileId, chunkIndex]`, index on `operationId` — `{ operationId, modelId, revision, fileId, chunkIndex, chunkData }`. `chunkData` is normalized to a `Blob` when staged, so reading the staging set returns references instead of cloning the bytes into the JavaScript heap; verification hashes one chunk at a time.
- `operations`, key path `operationId`, index on `status` — the `ModelDownloadOperation` record defined in `protocol.md` §11.2.

`source` is stored per file reference and reuses the catalog's `DownloadSourceProvider` type: when a fallback downloads different files from different providers, the installation keeps per-file provenance for audit (issue #46 decision; earlier drafts had a single installation-level source).

`commitStaging` requires the complete file set of a validated catalog entry: the repository rejects an empty list and duplicate file ids, verifies every listed file, but does not know the catalog itself. Passing the full validated file set is an explicit contract on ModelManager (issue #46) — an installation missing `lex` or a required vocabulary file must never be committed.

### 7.3. Chunked Download and Staging

Large files should be downloaded as a stream through the Fetch Streams API where supported by the target browser context.

DownloadManager reads `Response.body` in chunks and persists them to IndexedDB as they arrive. This avoids accumulating the entire download in a single `ArrayBuffer` or `Blob` in the JavaScript heap.

Chunk size is selected during implementation based on measurements. It must not be fixed without testing on target browsers and devices. The implementation stages decoded output in 4 MiB chunks (`DEFAULT_STAGING_CHUNK_BYTES`); the value is to be validated against peak memory on both target browsers during the issue #46 smoke test, and the peak memory of `verifyStaging`/`commitStaging` (which load the staged records of an operation for hashing and assembly) must be measured before the issue is closed.

Incremental SHA-256 hashing is used to process streamed data in chunks. `crypto.subtle.digest()` is not a streaming API and requires the complete input buffer.

Catalog attachments are physically zstd-compressed (`encoding: "zstd"`, MIME `application/zstd`), so the download pipeline decodes them itself. The implementation uses the `fzstd` library as the single decoder (the native `DecompressionStream('zstd')` API is not available across the target browsers) and runs it in a dedicated Web Worker (`src/background/models/download/zstd/zstd-decode-worker.ts`) so synchronous decompression never blocks the background context. The worker is fed compressed pieces of at most 64 KiB through transferable `ArrayBuffer`s and returns decoded chunks the same way; the next piece is pushed only after the previous decoded chunks have been staged, which bounds decoded memory to roughly one staging chunk. Each attempt cancels its response stream and releases the reader on exit, including HTTP rejection and staging-write failures, before retrying another source. The decoder instance (and its worker) is created per download attempt and destroyed afterwards; `fzstd`'s maximum back-reference distance (2^25 bytes) was verified against every current catalog attachment larger than 32 MiB (`technical-risks.md` R-16).

After download and verification, chunks remain associated with the staging operation until installation is committed. A model is not considered installed until every required file has been verified and the installation commit succeeds.

### 7.4. Runtime Loading

The storage format must not dictate how Bergamot loads a model.

Model bytes are read inside the engine context (bergamot.md §15.7): the offscreen document on Chrome and the background event page on Firefox read the shared IndexedDB through `createModelFileReader`, so runtime messaging never carries model binaries. The reader checks `Blob.size` against the per-file and total caps before converting to `ArrayBuffer`, and EngineHost applies the per-role alignments from the shared engine contracts and hands the buffers to the Worker as transferables.

Content integrity is established at install time; the read path does not re-compute SHA-256 digests. A read-time structural or size failure maps to `MODEL_LOAD_FAILED`, and a corrupted installation is marked as such and reported as `MODEL_VERIFICATION_FAILED` instead of reaching the Worker (§8.4).

EngineHost tracks loaded models per revision and reuses an identical revision without re-reading the files; a revision bump unloads the old model after the new files verify and leaves the model unloaded when the new load fails (bergamot.md §15.7).

The TranslationService tracks the models it loaded per revision, so a request for an already loaded model skips the `loadModel` exchange with the engine context. The tracked set is cleared whenever the engine is initialized again, reconciled against the engine status on every trim, and a worker that reports a missing model triggers an unload-and-load before the request is retried once. `ModelManager.checkModel` memoizes its answer and drops it on every status transition, on deletion and when a load fails; an answer whose status generation changed while its read was in flight is not cached.

Loaded-model memory is bounded across routes: the TranslationService trims the runtime to at most four loaded models by unloading the least recently used ones once its tracked set exceeds the cap. The trim reads the authoritative engine status and is skipped while the tracked set is within the cap, so translation requests do not probe the engine just to decide about trimming. Models with an active usage lease — including the route models of the current translation — are never evicted, so the cap only reclaims memory of previously used pairs and those pairs reload the next time they are translated.

The implementation must not assume that `Blob`, `ArrayBuffer`, and WASM memory share physical data or that the browser guarantees zero-copy behavior. Temporary JavaScript buffers should be released as soon as it is safe to do so.

### 7.5. Installation and Atomic Commit

Network downloads cannot be part of a single IndexedDB transaction. Installation is therefore implemented through staging and commit:

1. Create an operation with a unique `operationId`.
2. Persist file chunks in temporary storage.
3. Verify the size and SHA-256 of every file.
4. Confirm that all required files are present.
5. Create the installed revision record.
6. Atomically update installation metadata.
7. Remove staging data after a successful commit.

During an update, the old revision remains available until the new revision is successfully committed. A download or verification failure must not affect the existing installation.

### 7.6. Shared Files

If multiple models use the same physical artifact, ModelRepository maintains references to that shared file. A file is deleted only when no installed model or active operation references it.

### 7.7. Storage Persistence and Quotas

Glyphlet must:

- estimate available storage through `navigator.storage.estimate()`;
- request persistent storage through `navigator.storage.persist()` when appropriate;
- handle `QuotaExceededError`;
- verify that files actually exist;
- never assume that local storage is guaranteed to be persistent.

The preflight sizes an update for the commit peak, not just the incoming bytes: a re-download of an installed model requires room for the staged copy and the previous revision's files, which coexist until the commit transaction swaps them. A persistent storage request is issued (best-effort) when a download starts and is not guaranteed to be granted. A quota estimate also does not guarantee that a subsequent write will succeed.

## 8. Integrity Verification

### 8.1. File Size

After download, the actual size of each file is compared with the catalog's `sizeBytes`. A mismatch prevents installation.

### 8.2. SHA-256

The catalog provides a SHA-256 checksum for each file. The checksum is calculated over the complete file contents and compared with the trusted expected value before installation.

This detects corruption, incomplete downloads, and content mismatches.

SHA-256 does not authenticate the catalog itself. In the MVP, trust in checksums is based on the catalog bundled with the extension.

### 8.3. Hashing and Memory

Incremental SHA-256 is used for streamed downloads to avoid assembling the entire file in memory solely for verification.

The implementation must be tested for correctness, performance, and target-browser compatibility. Per-chunk hashes do not replace the full-file SHA-256 unless the catalog explicitly defines a different verification scheme.

### 8.4. Corrupted Models

A corrupted model:

- receives the `corrupted` status;
- is excluded from routing;
- is not passed to Bergamot Worker;
- can be deleted and downloaded again.

If corruption is detected during download, staging data for the affected file is removed and the operation fails.

## 9. Download Lifecycle

### 9.1. Workflow

1. The user initiates a download from the popup or confirms a download after requesting a translation.
2. ModelManager checks the catalog and runtime compatibility.
3. It checks whether the required revision is already installed.
4. It estimates the required disk space.
5. It creates an operation with an `operationId`.
6. DownloadManager downloads files with limited concurrency and writes chunks to staging.
7. Progress events are emitted.
8. File sizes and SHA-256 checksums are verified.
9. Installation is committed.
10. The operation completes with the `completed` status.

Operation states and message contracts are defined in `protocol.md`.

### 9.2. Download Progress

Each operation tracks:

- `operationId`;
- `modelId` and `revision`;
- current file;
- `downloadedBytes`;
- `totalBytes`, when known;
- current stage;
- percentage, only when it can be calculated reliably.

If `Content-Length` is missing or unreliable, the UI displays downloaded bytes without inventing a percentage.

Progress is sent through `model.download.progress`. Events are not the source of truth: after a restart, operation state is restored from OperationRepository.

Implemented counter semantics (issue #46): `totalBytes` is the sum of the decompressed `ModelFileEntry.sizeBytes` values of the resolved entry, and `downloadedBytes` counts decompressed bytes of fully staged files only — the counter is advanced once per completed file, which keeps it monotonic across source fallbacks and below `totalBytes` by construction. Compressed wire progress is used for the transfer itself, is never persisted into these counters, and events are emitted at stage transitions and file completions; the popup shows only the aggregated percentage in its progress island (`ui/mockup-spec.md` §2.6), never byte counts, so this granularity is sufficient. The percentage is the integer floor of `downloadedBytes / totalBytes`.

### 9.3. Cancellation

A download is cancelled by `operationId`. DownloadManager uses `AbortController` to stop active requests.

On cancellation:

- active and queued requests are stopped;
- temporary operation data is removed;
- the operation receives the `cancelled` status;
- the model is not registered as installed.

Cancelling a download must not remove a previously installed revision.

### 9.4. Failure Recovery and Background Lifecycle

Possible failure causes include:

- network errors;
- size or SHA-256 mismatches;
- insufficient storage;
- missing or incompatible models;
- invalid metadata;
- unavailable download sources.

Operation state is persisted in OperationRepository. However, persisting operation state does not mean that the download itself continues after its execution context terminates.

Chrome MV3 Background Service Workers may be stopped by the browser. The MVP must not promise uninterrupted downloads solely because the operation was recorded in IndexedDB.

After a restart, ModelManager checks operation state and staging data. If the download cannot be safely resumed, the operation is marked `interrupted`; the user can retry it. The affected file is downloaded again from the beginning.

The execution context responsible for long-running downloads must be decided consistently with `architecture.md` and a separate ADR. An Offscreen Document must not automatically be treated as a guarantee of unlimited execution time either.

Resumable downloads are not included in the MVP. Future support would require HTTP Range, ETag or another resource validator, safe partial-data storage, and full integrity verification after completion.

### 9.5. Implemented Download Semantics (issue #46)

The following decisions are implemented in `src/background/models/model-manager.ts` and bind the §9.1 workflow to concrete behavior:

- Downloads execute in the background context. For Chrome this is the MV3 Service Worker; the MVP accepts that the browser may suspend it mid-download (§9.4, R-05). The dedicated decode worker (§7.3) keeps decompression off the background thread.
- Files of one model are downloaded sequentially (limited concurrency of one). Different models share a global two-slot download budget: further downloads stay accepted and queued and start when a slot frees, so aggregate fetch/decode/IndexedDB pressure does not scale with the number of initiated pairs. Passing a slot to a queued operation transfers the existing reservation; draining the queue restores the full two-slot capacity for later downloads. Cancelling a queued download aborts its controller and the pipeline fails fast once it starts.
- A repeated `model.download` request for a model with an active operation attaches to it and returns the same `operationId`. A request for a model already installed at the current catalog revision fails with `MODEL_DOWNLOAD_FAILED` and `reason: "already-installed"`; consumers query `model.check` first. An installation of another (older) revision is replaced through staging-and-commit.
- Page download requests call `ModelManager.download(modelId, pageConsumerId)` for every missing model, including a model already downloading. Reading an existing `operationId` alone does not attach the page as a consumer: the manager must register it before another page can cancel its own subscription. Joining reuses the active operation rather than starting another download.
- The disk-space estimate is advisory: if `navigator.storage.estimate()` fails or reports no quota, the pre-flight check is skipped and hard quota errors are handled during staging (§7.7).
- `download` and `deleteModel` are serialized per `modelId` with a lock; deletion is refused with `RESOURCE_UNAVAILABLE` while an operation is active for the model. The §10.1 steps that unload the model through EngineHost arrive with the EngineHost model operations (issue #47) and are not part of the deletion flow yet; no model can be loaded into the engine before those exist.
- Background teardown (`destroy()`) aborts active fetches and the decode worker but records no transitions: stopping the Background is not a user cancellation, and the next start reconciles unfinished operations as `interrupted` (`protocol.md` §11.3).
- Terminal states are persisted before their events are emitted. If persisting a failure itself fails, no `model.download.failed` event is sent; recovery cleans up the leftovers on the next start.
- `model.check` derives the persistent status from the active operation and the installation record: an active operation reports `downloading`, a `corrupted` installation reports `corrupted`, and an installation at a different revision reports `not_installed` because it does not satisfy the current catalog entry.
- Terminal operation records are kept for status queries and removed after a 7-day retention on initialization; staging data of failed, cancelled, and interrupted operations is removed through `abortStaging`.

## 10. Model Deletion and Cleanup

### 10.1. User-Initiated Deletion

Before deleting a remote model, ModelManager must:

1. Prevent new operations from using the model.
2. Check active operations and translation requests.
3. Wait for dependent operations to finish or be cancelled.
4. Request model unloading through EngineHost.
5. Wait for WASM objects to be released.
6. Delete the installation record and files with no remaining references.
7. Update route availability.

These steps are implemented through the shared `ModelUsageCoordinator` (issue #47): translation acquires a lease on the models it uses and holds it until the translation finishes; `deleteModel` marks the model as deleting inside its per-model lock, which blocks new leases, drains existing ones, calls the composed `unloadModel` hook (EngineHost unloading), and only then deletes the installation. `ENGINE_NOT_READY` and `ENGINE_DISPOSED` from the hook are tolerated (an engine that is not running holds no model); a worker refusal for an in-use model (`RESOURCE_UNAVAILABLE`) fails the deletion so it can be retried later.

Files must not be deleted while Bergamot Worker is using their buffers or model instances.

Bundled models cannot be removed from the extension package by the user.

### 10.2. Automatic Cleanup

Automatic cleanup removes:

- staging chunks from cancelled or failed operations;
- temporary data from completed operations;
- orphaned files without active references;
- old revisions after a successful update and when no runtime dependencies remain.

Automatic LRU deletion of installed models is not included in the MVP. If storage is insufficient, users choose which models to remove.

### 10.3. Consistency Checks

ModelManager checks consistency between the catalog, installation records, files, and unfinished operations.

If a required file is missing, the model is not considered installed: `checkModel` reports `not_installed`, and a download request for the same revision falls through the metadata gate to a fresh download instead of answering already-installed, so a lost Blob self-heals without a manual delete. A file without a reference from an installation or active staging operation is treated as orphaned data and may be removed after confirming that no active references exist.

Startup recovery retries the idempotent staging cleanup for every terminal operation, so an abort whose write failed at terminal-transition time self-heals on the next start instead of persisting until the retention trim.

## 11. Disk Space and Memory Requirements

### 11.1. Disk Space

A minimum estimate for a new installation is:

```text
Required space =
    Download size
    + Staging overhead
    + Storage overhead
```

During an update, the old revision remains available until the new one is committed:

```text
Peak update space =
    Existing model size
    + New model size
    + Staging overhead
    + Storage overhead
```

Chunked staging makes temporary storage usage more manageable, but it does not eliminate the space required to keep the new revision before commit.

These are estimates. The browser manages IndexedDB quotas and physical storage allocation.

### 11.2. WASM Memory

The on-disk file size is not equivalent to runtime RAM usage.

Additional memory may be required for:

- download buffers;
- WASM linear memory;
- vocabularies and supporting structures;
- temporary Bergamot data;
- intermediate results from pivot translation.

Actual usage depends on the model, binding, and number of simultaneously loaded models.

For the MVP (model counts apply per engine instance: a Chromium worker pool replicates every loaded model on each live instance, so a pivot route is held twice at pool size 2 — `bergamot.md` §15.8):

- one active model for a direct route;
- up to two models for a pivot route, both held under the operation's usage lease and kept loaded until the translation settles;
- unloading of unused models (the LRU cap never evicts a leased model);
- limited concurrent translation requests;
- no unnecessary full-file copies in the JavaScript heap.

The pivot spike measured Node RSS at 55.3 MB baseline, 304.2 MB after loading both models and 522.6 MB after translations, with WASM linear memory growing by 46.9 MB (`docs/benchmarks/pivot-spike.md`; `technical-risks.md` R-11).

Browser peak memory for the engine part was measured in headless Chromium on 2026-12-08: 358 MB process tree with the page and no engine, 712 MB with one warm worker, 946 MB with two, 570 MB after the workers were terminated (`docs/benchmarks/engine-pool-spike.md`). The marginal worker costs the `BERGAMOT_INITIAL_MEMORY` reservation (~234 MB) almost exactly, and the cost is recovered on teardown. Browser measurement inside the packed MV3 offscreen document is still a release check.

Memory usage must be profiled on target devices.

### 11.3. Storage Permissions

`unlimitedStorage` is not requested automatically. Actual model sizes and IndexedDB behavior must be evaluated in target browsers first. Any need for this permission must be justified separately and aligned with `compatibility.md`.

## 12. Model States

### 12.1. Persistent Model Status

| Status | Description |
|---|---|
| `not_installed` | Required files are missing |
| `downloading` | A download operation is in progress |
| `installed` | All required files are installed and verified |
| `corrupted` | Files are missing, corrupted, or fail verification |

### 12.2. Download Operation Status

- `accepted`;
- `downloading`;
- `verifying`;
- `installing`;
- `completed`;
- `failed`;
- `cancelled`;
- `interrupted`.

These describe an operation, not the persistent state of a model.

### 12.3. Runtime Model Status

- `unloaded`;
- `loading`;
- `loaded`;
- `unloading`;
- `error`.

These states belong to EngineHost and Bergamot Worker and must not replace the installation status.

## 13. MVP Decisions Summary

| Area | Decision |
|---|---|
| Catalog format | Versioned JSON |
| Catalog location | Bundled with extension |
| Catalog contents | Auto-generated snapshot of every model compatible with the pinned runtime's capabilities; no fixed language, architecture, or version lists |
| Upstream | Mozilla Firefox Translations |
| Primary download storage | Official Mozilla-hosted GCS |
| Secondary mirror | Optional Glyphlet-managed mirror; not required for MVP |
| Model distribution | Remote models |
| Bundled models | Not included by default |
| User acquisition | On-demand download authorized by a translation request, plus an explicit Add models action in the Models section; no separate confirmation or catalog browsing UI |
| Model identity | Directional language pair |
| Versioning | Immutable revision (identity manifest hash) |
| Compatibility | Explicit model format compatibility mapped by generation policy |
| Routing | Direct route preferred; one pivot allowed; catalog resolution separate from installed filtering |
| Storage | IndexedDB |
| Download staging | Streamed chunks |
| Runtime loading | Determined by the actual Bergamot WASM binding |
| Integrity | File size and SHA-256 |
| Hashing | Incremental SHA-256 for streamed downloads |
| Progress | Best-effort events plus persisted operation state |
| Cancellation | AbortController |
| Resumable downloads | Not guaranteed in MVP |
| Model update | Commit new revision before removing the old revision |
| Shared files | Reference-based handling if files are actually shared |
| Model deletion | User initiated; runtime must unload first |
| Automatic cleanup | Temporary and orphaned data |
| Automatic LRU deletion | Not included |
| Storage quota | Estimate before download; handle quota errors |
| Runtime memory | One model for direct route, up to two for pivot |
