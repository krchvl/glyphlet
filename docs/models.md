# Model Catalog, Routing, and Storage

## 1. Purpose and Scope

This document describes how Glyphlet manages translation models: catalog metadata, versioning, compatibility, routing, distribution, downloads, storage, integrity verification, and deletion.

Bergamot models are not bundled with the extension by default. Users can install language-pair models in advance through the extension popup or download them when they first request a translation that requires them.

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

The following example illustrates the proposed structure. It does not describe an actual model or its real artifacts:

```json
{
  "schemaVersion": 1,
  "catalogVersion": "1",
  "models": [
    {
      "id": "en-de",
      "revision": "2026.10.1",
      "name": "English to German",
      "sourceLanguage": "en",
      "targetLanguage": "de",
      "architecture": "base",
      "runtimeCompatibility": {
        "bergamotApiVersion": "1.x",
        "modelFormatVersion": 1
      },
      "files": [
        {
          "id": "weights",
          "role": "model",
          "sizeBytes": 12345678,
          "sha256": "...",
          "sources": [
            {
              "provider": "mozilla",
              "url": "https://example.com/model.bin"
            }
          ]
        }
      ],
      "license": {
        "spdxId": "MPL-2.0",
        "url": "https://example.com/license"
      }
    }
  ]
}
```

Actual filenames, roles, versions, checksums, and licenses must be derived from verified Mozilla metadata and model artifacts. This example does not define the Mozilla Model Registry format.

### 2.3. Model Metadata

The main model fields are:

| Field | Purpose |
|---|---|
| `id` | Stable model identifier |
| `revision` | Immutable version of the model artifact set |
| `name` | Display name |
| `sourceLanguage` | Source language |
| `targetLanguage` | Target language |
| `architecture` | Model variant |
| `runtimeCompatibility` | Bergamot runtime and model format compatibility |
| `files` | Required files and their metadata |
| `license` | License and terms URL |

Each file entry defines:

- a unique `id` within the model;
- `role`, describing the file's purpose;
- `sizeBytes`, the expected file size;
- `sha256`, the expected checksum;
- one or more allowed download sources.

Additional parameters, such as memory alignment requirements, must only be included when confirmed by the documentation for the specific model and Bergamot binding in use.

### 2.4. Model File Structure

A Bergamot model may consist of multiple files. Depending on the artifact set, these may include model weights, a shortlist, vocabularies, and other supporting artifacts.

The catalog describes the actual file set of each model. It must not assume a fixed number of files or an identical structure across all model architectures.

If multiple models genuinely share a physical artifact, the storage layer may support shared file references. This is an implementation capability, not an assumption that the initial Mozilla model set necessarily contains shared files.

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

Bergamot must not be assumed to perform pivot translation automatically. Glyphlet may implement it by running two sequential translations. The capabilities and limitations of the selected WASM build must be verified before implementation.

### 4.4. Route Selection and Model Availability

RoutePlanner considers:

- whether the model exists in the catalog;
- runtime compatibility;
- availability and integrity of all required files;
- whether the model can be loaded into the runtime.

RoutePlanner does not download models. It returns the selected route and required model identifiers. ModelManager checks their availability and initiates downloads when necessary.

If neither a direct nor a pivot route is available, Glyphlet reports that the requested language pair is not currently supported.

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

### 5.5. Licensing

Licensing must be checked separately for every model and distributed file. The catalog stores an SPDX identifier when available, a license URL, and attribution requirements.

The Bergamot license does not automatically determine the license of the models. Distribution and usage terms must be reviewed before a model is added to the catalog.

## 6. User Model Management

### 6.1. Popup Model Library

The extension popup provides a model management section.

Users can:

- browse available language pairs;
- view download sizes;
- download models in advance;
- view download progress;
- cancel downloads;
- inspect installation status;
- delete models they no longer need.

The UI should distinguish download size from local storage usage when those values differ.

For a pivot route, the UI must show both required models and their combined download size.

### 6.2. On-Demand Model Download

When a user requests a translation and the required models are not installed, Glyphlet checks route availability and offers to download the missing models.

After confirmation, the download uses the same ModelManager and DownloadManager as a manual download initiated from the popup.

Translation starts after all required models have been downloaded, verified, and installed successfully.

The MVP does not silently start model downloads. If a required model is already installed, it is reused without another download.

### 6.3. Single Download Pipeline

Manual downloads and on-demand downloads use the same implementation. Separate download or installation pipelines must not be created for different UI entry points.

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

### 7.3. Chunked Download and Staging

Large files should be downloaded as a stream through the Fetch Streams API where supported by the target browser context.

DownloadManager reads `Response.body` in chunks and persists them to IndexedDB as they arrive. This avoids accumulating the entire download in a single `ArrayBuffer` or `Blob` in the JavaScript heap.

Chunk size is selected during implementation based on measurements. It must not be fixed without testing on target browsers and devices.

Incremental SHA-256 hashing is used to process streamed data in chunks. `crypto.subtle.digest()` is not a streaming API and requires the complete input buffer.

After download and verification, chunks remain associated with the staging operation until installation is committed. A model is not considered installed until every required file has been verified and the installation commit succeeds.

### 7.4. Runtime Loading

The storage format must not dictate how Bergamot loads a model.

When passing a model to the Worker, EngineHost and the Bergamot adapter use the actual API exposed by the selected WASM build. If the API supports allocating a WASM buffer and writing data into it incrementally, that approach should be preferred.

If the API requires a contiguous `ArrayBuffer`, the file may be assembled into a contiguous buffer when loading it into the runtime. Peak memory usage must then be measured using the largest supported model.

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

A persistent storage request is not guaranteed to be granted. A quota estimate also does not guarantee that a subsequent write will succeed.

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

If a required file is missing, the model is not considered installed. A file without a reference from an installation or active staging operation is treated as orphaned data and may be removed after confirming that no active references exist.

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

For the MVP:

- one active model for a direct route;
- up to two models for a pivot route;
- unloading of unused models;
- limited concurrent translation requests;
- no unnecessary full-file copies in the JavaScript heap.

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
| Upstream | Mozilla Firefox Translations |
| Primary download storage | Official Mozilla-hosted GCS |
| Secondary mirror | Optional Glyphlet-managed mirror; not required for MVP |
| Model distribution | Remote models |
| Bundled models | Not included by default |
| User acquisition | Manual popup download and on-demand download after confirmation |
| Model identity | Directional language pair |
| Versioning | Immutable revision |
| Compatibility | Explicit Bergamot API and model format compatibility |
| Routing | Direct route preferred; one pivot allowed |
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
