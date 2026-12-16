# Glyphlet

A lightweight browser extension for private, local webpage translation, built on Mozilla's
Bergamot translation engine. Page content never leaves the device: text is translated in a
local Web Worker with models downloaded once from Mozilla's official sources.

Supported browsers: Chromium (Chrome 127+, MV3) and Firefox Desktop (149+, MV3).

## Requirements

- Node.js >= 22.15.0 (`scripts/fetch-engine-artifacts.mjs` uses the built-in zstd support).
- pnpm 12 (`packageManager` in `package.json`). npm and yarn are not supported.

## Setup

```sh
pnpm install
pnpm dev          # Chromium dev build with HMR
pnpm dev:firefox  # Firefox dev build
```

The pinned Bergamot JS/WASM artifacts are fetched and hash-verified automatically as part of
every `build`/`zip` script; development sessions fetch them once per checkout. The artifacts
are not committed and land in `public/engine/`.

Type checking uses TypeScript 7 through the `@typescript/native` npm alias (`tsc`). Tools
that need the compiler API, including `typescript-eslint`, resolve `typescript` to
`@typescript/typescript6`, following Microsoft's
[side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0).
ESLint and `@eslint/js` remain on version 9 because `eslint-plugin-react` 7.37.5 does not
support ESLint 10's removed rule-context APIs.

## Scripts

| Command | Purpose |
|---|---|
| `pnpm dev` / `pnpm dev:firefox` | Development server with auto-reload |
| `pnpm build` / `pnpm build:firefox` | Production MV3 build into `.output/` |
| `pnpm zip` / `pnpm zip:firefox` | Build and package the store ZIPs |
| `pnpm verify:package` | Verifies each built target and ZIP contains the pinned engine files and the third-party notices |
| `pnpm test` | Vitest suite |
| `pnpm compile` | TypeScript type check |
| `pnpm lint` / `pnpm format:check` | Style checks |
| `pnpm artifacts:fetch` | Fetch and verify the pinned engine artifacts manually |

Runtime integration tests exercise the real pinned Bergamot engine when its test models are
present in `.cache/bergamot-test-models/` (fetched by `artifacts:fetch`); without them those
suites skip. CI runs them with artifacts fetched on pull requests, pushes to `main`, and the
weekly schedule.

## Project structure

- `src/entrypoints/` — WXT entrypoints (background, content runtime, MAIN-world SPA hook,
  offscreen host, popup).
- `src/background/` — coordination: message routing, sender policy, translation service,
  engine adapters, model manager.
- `src/content/` — page side: document session, page-translation pipeline, nonvisual page coordinator.
- `src/engine/` — Bergamot worker, EngineHost, model registry.
- `src/models/` — bundled model catalog and route planning.
- `src/shared/` — messaging contracts, transport, UI primitives, design tokens.
- `src/widgets/` — popup widgets and the current-page screen.
- `docs/` — architecture, protocol, security, license, and UI specifications;
  `AGENTS.md` describes the development rules.

## Licensing

The extension bundles MPL-2.0 Bergamot artifacts and MIT/Apache-2.0/OFL-licensed libraries;
`THIRD_PARTY_NOTICES.md` and `docs/license.md` describe the obligations. Builds embed a
generated notices inventory and the verbatim license texts of every bundled dependency.
