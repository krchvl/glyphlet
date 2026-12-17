# Third-Party Notices

Glyphlet’s own application code is licensed under the MIT License in `LICENSE`,
except where a file states otherwise. The components below retain their own licenses.

This file lists third-party components bundled with or fetched for Glyphlet, together
with their licenses and provenance. Distribution obligations and the full release
compliance workflow are defined in `docs/license.md`.

## Bergamot Translator (WASM runtime)

- **Files**: `public/engine/bergamot-translator.js`, `public/engine/bergamot-translator.wasm`
- **Version**: Bergamot Translator v0.6.0, source revision `1de4a085d3a7afb625c51a60aabb5ad298e4059f`
- **License**: MPL-2.0 (see `LICENSES/bergamot-translator.MPL-2.0.txt`)
- **Provenance**:
  - WASM binary: Mozilla Remote Settings, bucket `main`, collection `translations-wasm-v2`,
    record `ce71828c-5e7a-4024-8f18-03064bf0b9f0` (record version `4.0`, `fx_release` 144.0a1).
  - JS glue: mozilla-central revision `c7818d570e8e3a5d326483f62276b7b2494b72ed`
    (`toolkit/components/translations/bergamot-translator/bergamot-translator.js`, Bug 1970390).
- **Checksums, exact URLs and the pinned revision are recorded in `engine-artifacts.lock.json`.**
  The artifacts are downloaded and verified at build preparation time by
  `scripts/fetch-engine-artifacts.mjs` (`pnpm artifacts:fetch`); they are not committed to this
  repository and are never fetched from remote sources at extension runtime.

Mozilla, Firefox, and Bergamot are trademarks of their respective owners. Glyphlet is not
affiliated with or endorsed by the Mozilla project.
