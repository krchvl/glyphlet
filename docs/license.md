# Dependency, License and Model Distribution Review

## 1. Purpose and scope

This document records the licensing review and distribution decisions for Glyphlet's third-party software, translation engine, WebAssembly artifacts, and translation models.

The review covers:
- Bergamot Translator and its Marian NMT foundation.
- Mozilla's Firefox Translations runtime and model artifacts.
- WASM, JavaScript glue code, and compiled third-party libraries.
- The planned WXT, React, and TypeScript stack.
- Model hosting, download, mirroring, and redistribution.
- Required license notices, source availability, and release checks.

This is an engineering-level license review, not a legal opinion. License status must be checked against the exact revision and binary included in each release. A repository-level license is not sufficient evidence that every vendored file, generated artifact, model, or transitive dependency has the same license.

## 2. Review status and decisions

| Component | Identified license | Glyphlet decision |
|---|---|---|
| Bergamot Translator | MPL-2.0 | Approved for integration subject to MPL compliance |
| Mozilla Bergamot JS/WASM artifacts | MPL-2.0 | Approved for bundling with notices and corresponding source availability |
| Mozilla Firefox Translations models, including generation 3.x | MPL-2.0 | Approved for user-initiated redistribution subject to notices and per-revision verification |
| Marian NMT upstream | MIT | Track separately from the Mozilla fork and Bergamot additions |
| fzstd | MIT | Approved as the bundled zstd decoder for model downloads (issue #46); include the notice in the extension package |
| WXT | MIT | Compatible with the planned project stack |
| React and React DOM | MIT | Compatible with the planned project stack |
| TypeScript | Apache-2.0 | Compatible with the planned project stack |
| Other JavaScript dependencies | Per-package license | Must be inventoried from the actual lockfile before release |

The decisions above do not replace the dependency inventory for the exact Glyphlet build. The current project lockfile must be scanned to identify all direct and transitive packages, including build-time dependencies.

## 3. Bergamot Translator and Marian NMT

Bergamot Translator is the on-device translation engine used by Firefox Translations. It provides a C++ API and a WebAssembly interface for browser integration. It is based on a fork of Marian NMT and adds functionality such as sentence iteration and source-to-target HTML tag alignment.

The Bergamot Translator repository is licensed under MPL-2.0. Mozilla's Firefox integration also distributes the Bergamot runtime through its own build and Remote Settings release process.

Marian NMT's upstream project is MIT-licensed. This does not mean that the complete Bergamot repository or Mozilla's modified fork can be treated as MIT. The Mozilla fork, Bergamot-specific code, patches, and compiled artifacts must be reviewed using their actual source provenance and notices.

Glyphlet should use the official Mozilla-compatible Bergamot runtime rather than copying an arbitrary binary from another extension. The integration must pin a specific runtime release and keep its JavaScript glue and WASM binary from the same release. A mismatched glue/WASM pair may fail at runtime.

### 3.1. Third-party libraries compiled into WASM

A compiled WASM file may contain code from multiple libraries. The top-level Bergamot license does not eliminate the notice obligations of those libraries.

The Bergamot/Marian dependency tree includes or may include components with licenses such as:
- MIT — Marian, intgemm, yaml-cpp, spdlog, and other components.
- Apache-2.0 — SentencePiece, Abseil, and ssplit-cpp components.
- BSD-2-Clause and BSD-3-Clause — libraries such as Darts-clone, fmt, CLI11, and protobuf-related components.
- MPL-2.0 — components such as Eigen's MPL-covered portions.

The exact set depends on the selected upstream revision and WASM build configuration. This list is an initial audit checklist, not a definitive bill of materials for every Mozilla runtime release.

Before bundling a runtime, inspect the exact source revision, submodules, build manifests, vendored dependency licenses, and generated artifact notices. Record the result in the release's third-party inventory.

## 4. WASM binaries and build artifacts

The JavaScript glue and `.wasm` runtime are executable artifacts. Their licensing must be reviewed independently from Glyphlet's own TypeScript source and from the translation models.

The selected policy is:
- Bundle the pinned Bergamot JavaScript glue and WASM runtime with the extension.
- Do not fetch executable JavaScript or WASM from arbitrary remote sources at runtime.
- Keep the glue file and WASM binary from the same upstream release.
- Record the upstream repository, exact commit or release identifier, artifact URL, file size, and SHA-256 digest.
- Include the applicable MPL-2.0 text and all required third-party notices in the extension package.
- Provide recipients with access to the corresponding source code and build provenance.

Generated artifacts must not be considered license-free merely because Glyphlet did not compile them itself. The Emscripten runtime and system libraries compiled into the binary may carry their own notices and license terms. These must be captured from the exact build inputs.

A release must not use an unpinned `latest` URL for the runtime. Upgrading the runtime is an explicit maintenance change that includes compatibility tests, hash updates, and a refreshed license inventory.

Implementation of this policy for the Bergamot runtime:
- `engine-artifacts.lock.json` records the upstream repository, exact revisions, artifact URLs, compressed and decompressed sizes, SHA-256 digests, license, and provenance for the pinned glue and WASM binary (and for the integration test model).
- `scripts/fetch-engine-artifacts.mjs` (`pnpm artifacts:fetch`, chained into every build and zip script) downloads and hash-verifies the artifacts at build preparation time; fetched files are never committed and never fetched from remote sources at extension runtime.
- `LICENSES/bergamot-translator.MPL-2.0.txt` carries the MPL-2.0 text vendored by Mozilla with the glue, and `THIRD_PARTY_NOTICES.md` carries the component entry and provenance summary.

## 5. Firefox Translations model licenses

Mozilla's `mozilla/translations` project identifies its model files as MPL-2.0 and publishes them through Mozilla-hosted model infrastructure.

There was a specific licensing ambiguity for generation 3.x model weights distributed through the `translations-models-v2` Remote Settings collection: the records initially did not contain a license field, and the old model repository's license did not automatically settle the question for artifacts distributed outside that repository.

This ambiguity was addressed directly by a Mozilla project collaborator on June 17, 2026, who confirmed that generation 3.x model weights use the same MPL-2.0 license. The clarification was merged into the repository on August 13, 2026, through PR #1454.

For Glyphlet, the resulting decision is:
- Treat the reviewed Mozilla model files as MPL-2.0.
- Preserve the upstream attribution and license information.
- Record the exact model revision and source metadata for every distributed model.
- Verify each selected model catalog entry before redistribution.
- Do not assume that third-party model files found elsewhere are covered by Mozilla's license.

Model weights, training code, and training corpora are different assets. The MPL statement for the released model files does not grant Glyphlet rights to redistribute the underlying training datasets. Dataset provenance and any separate dataset restrictions remain outside this model-file license decision.

## 6. Model distribution strategy

Large model files must not be bundled into the extension archive in the MVP.

Glyphlet uses the following distribution model:
- The extension package contains the application, the pinned Bergamot runtime, a versioned model catalog, and license notices.
- Translation models are downloaded on demand.
- Users may pre-download available language pairs from the extension popup.
- If a user starts a translation without the required model installed, Glyphlet checks availability and offers or initiates the required download.
- Selecting a language in settings alone must not trigger a model download.

The Mozilla-hosted model source is primary. The configured official Google Cloud Storage location is used as a mirror/fallback according to the model catalog. Glyphlet must not silently introduce unrelated third-party mirrors.

The model catalog is the source of truth for:
- Model identity and revision.
- Language direction.
- Required files.
- File sizes.
- SHA-256 digests.
- Runtime compatibility.
- Source and mirror URLs.
- License identifier and license URL.
- Attribution and upstream source.

Every downloaded file must be verified against the trusted catalog before it is committed to permanent storage. A mirror must provide the same bytes expected by the catalog. A checksum obtained from the same untrusted mirror response is not sufficient.

An independently operated mirror may be considered in the future, but it requires an explicit trust decision. Its metadata must not replace the trusted catalog without authentication and integrity protection.

### 6.1. Redistribution conditions

MPL-2.0 permits redistribution, including commercial redistribution, subject to its conditions. Glyphlet must not interpret this as permission to remove notices or to impose terms that restrict recipients' MPL rights.

For unchanged model files:
- Preserve the upstream license and copyright information.
- Identify Mozilla and the upstream model source.
- Record the exact model revision and hashes.
- Provide an accessible source/download reference for the corresponding artifacts.
- Do not modify the model files unless the resulting licensing and compatibility implications have been reviewed.

If Glyphlet modifies or repackages model files, the release must record what changed and undergo a separate license review. Compression, format conversion, quantization, or other transformations must not be assumed to be legally neutral or technically reversible.

## 7. MPL-2.0 implications for Glyphlet

MPL-2.0 is a file-level copyleft license. It does not automatically require the entire Glyphlet application to be licensed under MPL-2.0 merely because Glyphlet includes a separate MPL-licensed runtime.

A Larger Work may combine MPL-covered files with independent files under other terms, provided that the MPL requirements are met for the covered software.

The practical requirements for Glyphlet are:

1. Preserve existing license and copyright notices in MPL-covered source files.
2. License distributed MPL-covered source files, including applicable modifications, under MPL-2.0.
3. Make the corresponding source form available when distributing covered executable artifacts.
4. Clearly inform recipients where the source form and MPL license can be obtained.
5. Do not add terms that restrict recipients' rights to the MPL-covered files.
6. Keep MPL-covered code in identifiable files and avoid copying it into unrelated Glyphlet files without tracking the resulting licensing scope.

The source offer for a bundled WASM runtime must point to the source revision corresponding to that exact binary. A link to the current upstream branch is insufficient if the binary was built from another commit or includes local patches.

Glyphlet's own application code is licensed under the MIT License in the root `LICENSE`, except where a file states otherwise. `package.json` declares `MIT`. This grant does not relicense third-party software, model artifacts, or separately licensed assets. Their original licenses, notices, and source-availability obligations remain applicable. Both browser packages include the application `LICENSE` alongside the third-party notices.

## 8. JavaScript and TypeScript dependency review

The planned frontend stack includes WXT, React, and TypeScript.

The upstream projects identify the following licenses:
- WXT — MIT.
- React and React DOM — MIT.
- TypeScript — Apache-2.0.

These licenses are compatible with an application that also includes separately distributed MPL-2.0 components, subject to the obligations of each license.

This is a baseline review of the intended stack, not a completed scan of Glyphlet's current dependency tree. The exact `package.json` and lockfile must be checked before release.

The final dependency inventory must include:
- Direct production dependencies.
- Transitive production dependencies included in extension bundles.
- Build tools and plugins that contribute code to release artifacts.
- Development and test dependencies in the source repository, where relevant to source redistribution.
- Embedded or generated assets that do not appear as ordinary npm dependencies.

For each dependency, record package name, version, source repository, SPDX license identifier or expression, copyright/notice requirements, and whether it is included in the shipped extension.

Do not rely exclusively on the `license` field in npm metadata. Verify the package's actual license file and any bundled third-party notices when the license is missing, ambiguous, or inconsistent.

### 8.1. License acceptance policy

The following policy applies to new dependencies:

| License category | Policy |
|---|---|
| MIT, ISC, BSD-2-Clause, BSD-3-Clause | Accept with required notices |
| Apache-2.0 | Accept with license and NOTICE obligations where applicable |
| MPL-2.0 | Accept with file-level copyleft compliance |
| GPL, LGPL, AGPL | Requires separate compatibility review before adoption |
| Non-commercial, source-available, custom, or field-of-use restrictions | Do not adopt without explicit approval |
| Missing, ambiguous, or conflicting license | Do not include in a release until resolved |

A dependency must not be added solely because it is popular or already included by another project. Each new runtime dependency increases the shipped software and compliance surface.

## 9. Attribution and license notices

Every release must include a third-party notices section.

The package should contain:
- `LICENSE` — the MIT license for Glyphlet’s own application code.
- `THIRD_PARTY_NOTICES.md` — component names, versions, licenses, attribution, and source links.
- `LICENSES/` — applicable license texts and required notice files.
- A source reference for MPL-covered runtime files, including the exact revision and any Glyphlet patches.
- Model license and provenance metadata in the model catalog or an associated notice.

For each component, the notice should record:
- Component name.
- Version, commit, or artifact revision.
- Copyright holder where available.
- SPDX license identifier or expression.
- Upstream source URL.
- Shipped file or bundle location.
- Whether the component was modified.
- Source availability location, where required.

The extension's UI should provide an accessible Legal / Open Source Notices page or equivalent route to the packaged notices. The package itself must retain the notices even if the UI is unavailable.

Do not use Mozilla, Firefox, or Bergamot branding in a way that implies official sponsorship or endorsement. Attribution does not grant trademark rights.

## 10. Release compliance workflow

Every release containing third-party software or models must pass the following checks:

1. Generate a dependency inventory from the committed lockfile.
2. Scan direct and transitive package licenses.
3. Manually review unknown, custom, copyleft, or conflicting licenses.
4. Inspect the exact Bergamot source revision, submodules, and WASM build inputs.
5. Verify that the JS glue and WASM binary belong to the same runtime release.
6. Verify model catalog revisions, file sizes, and SHA-256 digests.
7. Confirm that model files and runtime artifacts retain the required attribution and license references.
8. Generate or update `THIRD_PARTY_NOTICES.md` and the `LICENSES/` directory. The build does this automatically: the `build:done` hook runs `scripts/generate-third-party-notices.mjs`, which copies the application `LICENSE`, writes the root notices plus the generated production-dependency inventory and copies every bundled package's verbatim license text into `LICENSES/` inside each shipped target.
9. Verify that the source archive contains the source form and build information required for covered MPL artifacts.
10. Run release checks on both Chrome and Firefox packages. `pnpm verify:package` fails the release when a target or ZIP lacks `LICENSE`, `THIRD_PARTY_NOTICES.md`, the `LICENSES/` entries, or the pinned engine files.

Any change to the runtime, model generation, model catalog, or a dependency with a different license must trigger a review before release.

The release must be blocked if a shipped component has no identifiable license, the exact artifact provenance is unknown, or required notices/source references are missing.

## 11. Potential legal and distribution restrictions

The main risks are:

- **MPL compliance:** modifications to MPL-covered files and distribution of executable artifacts require corresponding source availability and notices.
- **Third-party code inside WASM:** the runtime may contain components under several licenses; checking only Bergamot's root license is insufficient.
- **Model provenance:** the model-file license does not automatically settle rights for training datasets or other source corpora.
- **Artifact mismatch:** an outdated license notice or source link may not correspond to the actual binary being shipped.
- **Model mirror trust:** a mirror must not become an independent source of model authenticity.
- **Trademark use:** Mozilla, Firefox, and Bergamot names and marks must not imply affiliation or endorsement.
- **Marketplace distribution:** extension store policies and jurisdiction-specific rules may impose additional requirements beyond open-source licenses.

Commercial distribution is not inherently prohibited by MIT or MPL-2.0. However, compliance with an open-source license does not resolve trademark, dataset, consumer-protection, privacy, or other jurisdiction-specific legal questions.

A legal review is recommended before a public commercial release, particularly for the interpretation and redistribution of model artifacts and their training-data provenance.

## 12. MVP decisions

| Area | Decision |
|---|---|
| Application license | MIT for Glyphlet’s own code, except separately licensed files |
| Bergamot runtime | Mozilla-compatible, pinned release |
| Runtime delivery | Bundled JS/WASM with notices and source reference |
| Model delivery | Download on explicit user action or first translation request |
| Model source | Mozilla-hosted primary source, official GCS mirror/fallback |
| Model license | MPL-2.0 for reviewed Mozilla model artifacts |
| Model modification | Not allowed in MVP |
| Model catalog | Versioned and bundled with the extension |
| JavaScript stack | WXT/React MIT, TypeScript Apache-2.0 baseline |
| Dependency inventory | Generated from the exact lockfile before release |
| License notices | `THIRD_PARTY_NOTICES.md` and `LICENSES/` |
| Full legal clearance | Required before commercial distribution |

## 13. References

- Bergamot Translator: https://github.com/browsermt/bergamot-translator
- Mozilla Firefox Translations: https://github.com/mozilla/translations
- Firefox Translations model registry: https://mozilla.github.io/translations/firefox-models/
- Mozilla model license clarification, issue #1434: https://github.com/mozilla/translations/issues/1434
- Mozilla model license clarification, merged PR #1454: https://github.com/mozilla/translations/pull/1454
- Firefox Source Docs — The Bergamot Translator: https://firefox-source-docs.mozilla.org/toolkit/components/translations/resources/03_bergamot.html
- Marian NMT: https://github.com/marian-nmt/marian
- Mozilla Public License 2.0: https://www.mozilla.org/en-US/MPL/2.0/
- MPL 2.0 FAQ: https://www.mozilla.org/en-US/MPL/2.0/FAQ/
- WXT license: https://github.com/wxt-dev/wxt/blob/main/LICENSE
- React license: https://github.com/facebook/react/blob/main/LICENSE
- TypeScript license: https://github.com/microsoft/TypeScript/blob/main/LICENSE
