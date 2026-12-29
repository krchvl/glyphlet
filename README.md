<div align="center">

<img src="src/assets/brand/glyphlet-icon-light-vector.svg" alt="Glyphlet logo" width="76" />

# Glyphlet

**Private translation. Right where you read.**

Webpages and text, translated on your device. No account. No translation API key.

[![Status: Preview](https://img.shields.io/badge/status-preview-64748B?style=flat-square)](#install)
[![Chrome 127+](https://img.shields.io/badge/Chrome-127%2B-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](docs/compatibility.md)
[![Firefox Desktop 149+](https://img.shields.io/badge/Firefox-149%2B-FF7139?style=flat-square&logo=firefoxbrowser&logoColor=white)](docs/compatibility.md)
[![Translation: On device](https://img.shields.io/badge/translation-on_device-4D4CEB?style=flat-square)](#privacy-and-security)

**[Get started](#install)** · [Popup demo](#translate-in-the-popup) · [Page demo](#read-the-whole-page) · [Documentation](#documentation)

**English** · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [Italiano](README.it.md) · [Русский](README.ru.md) · [简体中文](README.zh-CN.md)

</div>

The translated READMEs cover the sections for users. Development, validation commands, and architecture are documented only in this English README and in `docs/`.

## Translate in the Popup

Choose a language pair, type or paste, and read the translation side by side. Swap the direction when the conversation turns around.

<p align="center">
  <img src="docs/media/text-translation.gif" alt="Actual Glyphlet popup: typing English text, receiving Spanish, swapping the languages, and translating a new Spanish sentence into English" width="504" />
</p>

<p align="center">
  <sub>English → Spanish → English · Real local translation · Up to 5,000 characters</sub>
</p>

## Read the Whole Page

Translate eligible page content in place, keep supported links and inline formatting, and return to the original with **Restore original**.

![Translating an English article into Spanish and restoring the original page](docs/media/page-translation.gif)

<details>
<summary>View the translated page as a still image</summary>

![A page translated from English to Spanish beside Glyphlet's page controls](docs/media/page-translation.png)

</details>

## Your Theme, Your Workspace

The same compact workspace in **System**, **Light**, and **Dark**, with searchable language pickers and copy controls within reach.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-dark.png" />
    <img src="docs/media/popup-light.png" alt="Glyphlet's compact text translator, showing English and Spanish side by side in the reader's preferred theme" width="460" />
  </picture>
</p>

<p align="center">
  <sub><a href="docs/media/popup-light.png">View light</a> · <a href="docs/media/popup-dark.png">View dark</a> · <a href="docs/media/README.md">About the captures</a></sub>
</p>

### Page Translation Within Reach

The compact **Translate this page?** offer sits above the text translator. Open it to choose the page's languages, start translation, and adjust automatic translation and suggestions for the site.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-offer-dark.png" />
    <img src="docs/media/popup-offer-light.png" alt="Glyphlet text translator with the compact Translate this page offer and English-to-Spanish direction above it" width="420" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/popup-page-controls-dark.png" />
    <img src="docs/media/popup-page-controls-light.png" alt="Expanded page translation controls with source and target language selectors, Translate page action, automatic site translation, and suggestion preferences" width="420" />
  </picture>
</p>

<p align="center">
  <sub>Page offer: <a href="docs/media/popup-offer-light.png">light</a> / <a href="docs/media/popup-offer-dark.png">dark</a> · Page controls: <a href="docs/media/popup-page-controls-light.png">light</a> / <a href="docs/media/popup-page-controls-dark.png">dark</a></sub>
</p>

## Built for Everyday Reading

| Local by design                                                                                 | Familiar pages                                                                                    | Personal preferences                                                                                         |
| :---------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------- |
| Bergamot runs on your device. Downloaded language resources are reused for future translations. | Translate in place, preserve supported page structure, and restore the original when you need it. | Save language pairs, translate sites automatically, and control which sites and languages offer translation. |

Built-in dictionaries and your own saved phrases keep supported whole-sentence or whole-segment translations consistent. Language resources download on the first translation request; changing a preference starts no download. Available directions come from the bundled catalog, and some use an intermediate language.

The interface follows your browser's language by default (English, Russian, German, Spanish, French, Italian, or Simplified Chinese) and can be changed in Settings; translation languages are chosen separately in the popup.

---

## Install

Glyphlet is in preview. Build the current source to try the version documented here.

**Requirements:** Node.js >= 22.15.0 and pnpm 12.16.1, as pinned in [package.json](package.json). Use pnpm to install dependencies and run project scripts.

```sh
git clone https://github.com/krchvl/glyphlet.git
cd glyphlet
pnpm install --frozen-lockfile
```

### Chrome / Chromium

```sh
pnpm build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select `.output/chrome-mv3`.
3. Pin Glyphlet, open a webpage, and choose a language pair in the popup.

### Firefox Desktop

```sh
pnpm build:firefox
```

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on** and select `.output/firefox-mv3/manifest.json`.
3. Grant the extension access to the pages you want to translate.

Firefox temporary add-ons are removed when the browser restarts. Configured minimum targets are Chrome 127 and Firefox Desktop 149; see [browser compatibility](docs/compatibility.md) for runtime details and restrictions.

Production builds fetch and hash-verify the pinned engine artifacts automatically. A network connection is also required for the first download of a language pair's resources.

## Privacy and Security

- **Local translation:** page content, typed text, and dictionary phrases are processed on your device, without a remote translation API.
- **Verified resources:** language data downloads from the Mozilla CDN configured in the bundled catalog. Installation checks file sizes and SHA-256 hashes. Executable engine code is packaged with the extension.
- **Local storage:** preferences and the last typed text and successful result are saved in `storage.local`; language binaries and dictionaries live in IndexedDB. Privacy settings include controls to clear saved text and page-translation choices.
- **Explicit browser access:** HTTP/HTTPS host access enables page translation; frame navigation uses `webNavigation`. Chromium also uses an offscreen document and a CDN-specific request-header rule for resource downloads.
- **Untrusted content handling:** runtime messages are validated, translated HTML uses a strict allowlist, and page rendering retains original DOM content for restoration.

Read the [security model](docs/security.md), [browser permissions](docs/compatibility.md), and [model lifecycle](docs/models.md) for implementation details.

<details>
<summary>Browser restrictions and current scope</summary>

Glyphlet currently translates supported HTML page content and text entered in its popup. Browser-internal pages, extension stores, and built-in PDF viewers are restricted. Complex page blocks may remain in their original language when safe reconstruction is not possible.

Page language suggestions use the document's declared language. Dictionary replacements require an unambiguous whole-segment or whole-sentence match; partial terms inside longer sentences and HTML segments are not substituted.

Translation quality, speed, and storage use depend on the language resources, hardware, and page structure. See [project status](PROJECT_STATE.md) and [technical risks](docs/technical-risks.md) for verification coverage and remaining work.

</details>

## Development

[![CI: GitHub Actions](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)](https://github.com/krchvl/glyphlet/actions/workflows/ci.yml)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4D4CEB?style=flat-square)](wxt.config.ts)

Fetch the engine and real-engine test fixtures once before starting a clean development checkout:

```sh
pnpm artifacts:fetch
pnpm dev
```

For Firefox, use `pnpm dev:firefox`. Load the generated development extension manually using the browser's extension tools; browser auto-launch is disabled in the WXT configuration.

<details>
<summary>Commands and validation</summary>

| Command                             | Purpose                                                                               |
| :---------------------------------- | :------------------------------------------------------------------------------------ |
| `pnpm compile`                      | TypeScript type check                                                                 |
| `pnpm lint`                         | ESLint checks                                                                         |
| `pnpm format:check`                 | Prettier checks                                                                       |
| `pnpm test`                         | Vitest suite (see [testing](docs/testing.md))                                          |
| `pnpm artifacts:fetch`              | Fetch and verify pinned engine artifacts and integration-test resources               |
| `pnpm build` / `pnpm build:firefox` | Production Chromium / Firefox MV3 builds                                              |
| `pnpm zip` / `pnpm zip:firefox`     | Build and package each browser target                                                 |
| `pnpm verify:package`               | Verify built targets and ZIPs contain the pinned engine files and third-party notices |

[CI](https://github.com/krchvl/glyphlet/actions/workflows/ci.yml) runs lint, type, format, and unit checks, both browser builds, and a dedicated real-engine integration job. Local runtime integration suites skip when fixtures in `.cache/bergamot-test-models/` are absent; `pnpm artifacts:fetch` enables them.

</details>

<details>
<summary>Architecture and toolchain</summary>

| Path                                   | Responsibility                                                                         |
| :------------------------------------- | :------------------------------------------------------------------------------------- |
| [`src/entrypoints/`](src/entrypoints/) | WXT background, content, SPA hook, offscreen, and popup entrypoints                    |
| [`src/background/`](src/background/)   | Routing, sender policy, translation coordination, engine adapters, and model lifecycle |
| [`src/content/`](src/content/)         | Document sessions, page segmentation, scheduling, rendering, and restoration           |
| [`src/engine/`](src/engine/)           | Bergamot Worker, EngineHost, and model registry                                        |
| [`src/models/`](src/models/)           | Bundled catalog and translation-route planning                                         |
| [`src/shared/`](src/shared/)           | Messaging contracts, transport, UI primitives, and design tokens                       |
| [`src/widgets/`](src/widgets/)         | Popup widgets and current-page controls                                                |

Chromium runs the engine Worker inside an offscreen document coordinated by the background service worker. Firefox uses a background event page and Worker. Content scripts own page DOM interaction.

Type checking uses TypeScript 7 through the `@typescript/native` alias (`tsc`). Compiler-API consumers, including `typescript-eslint`, resolve `typescript` to `@typescript/typescript6`. ESLint and `@eslint/js` stay on version 9 for compatibility with `eslint-plugin-react` 7.37.5.

Fetched engine files live in `public/engine/` and are not committed. Follow [AGENTS.md](AGENTS.md) and the architectural documentation when changing runtime boundaries or contracts.

</details>

## Documentation

[Documentation guide](docs/README.md) · [Using Glyphlet](docs/usage.md)

[Project state](PROJECT_STATE.md) · [Architecture](docs/architecture.md) · [Browser support](docs/compatibility.md) · [UI design system](docs/ui/design-system.md)

This README is also available in [German](README.de.md), [Spanish](README.es.md), [French](README.fr.md), [Italian](README.it.md), [Russian](README.ru.md), and [Simplified Chinese](README.zh-CN.md). The translated files cover the user-facing sections only; the technical documentation stays in English.

<details>
<summary>Browse the technical documentation</summary>

| Topic                        | Reference                                                                                                           |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------ |
| Status and scope             | [Project state](PROJECT_STATE.md) · [Requirements](docs/requirements.md)                                            |
| Runtime architecture         | [Architecture](docs/architecture.md) · [Background](docs/background.md)                                             |
| Page behavior                | [Page translation and restoration](docs/page-translation.md)                                                        |
| Browser support              | [Compatibility](docs/compatibility.md)                                                                              |
| Privacy and trust boundaries | [Security](docs/security.md)                                                                                        |
| Translation resources        | [Bergamot integration](docs/bergamot.md) · [Model lifecycle](docs/models.md) · [Dictionaries](docs/dictionaries.md) |
| Internal communication       | [Message protocol](docs/protocol.md) · [Transport](docs/transport.md)                                               |
| Interface                    | [UI documentation](docs/ui/README.md) · [Design system](docs/ui/design-system.md)                                   |
| Known constraints            | [Technical risks](docs/technical-risks.md)                                                                          |

</details>

## Contributing and Support

[Report a bug or propose a feature](https://github.com/krchvl/glyphlet/issues/new/choose), or review [pull requests](https://github.com/krchvl/glyphlet/pulls). Include the browser version, language direction, and a minimal reproduction when reporting a problem. Use a public or synthetic example instead of private page content.

Before contributing, read [AGENTS.md](AGENTS.md) and the relevant documentation. Keep changes focused, add regression coverage for behavioral fixes, and run the checks appropriate to the affected browser targets.

## Licensing and Attribution

Glyphlet's own application code is licensed under the [MIT License](LICENSE), except where a file states otherwise. Third-party components retain their respective licenses: Bergamot and the downloaded Mozilla translation models are covered by MPL-2.0; bundled dependencies include MIT, Apache-2.0, and OFL-licensed components.

See [third-party notices](THIRD_PARTY_NOTICES.md), [license texts](LICENSES/), and [licensing requirements](docs/license.md). Builds embed a generated dependency inventory and the verbatim license texts of bundled dependencies. Glyphlet is not affiliated with or endorsed by Mozilla.
