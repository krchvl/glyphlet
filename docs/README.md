# Documentation

Start with the [product overview and installation](../README.md), the [usage guide](usage.md), and [project state](../PROJECT_STATE.md). Project state distinguishes implemented behavior from planned work and records the limits of browser verification.

The root README is also available in the other six interface locales: [German](../README.de.md), [Spanish](../README.es.md), [French](../README.fr.md), [Italian](../README.it.md), [Russian](../README.ru.md), and [Simplified Chinese](../README.zh-CN.md). They cover the user-facing sections only; this documentation directory stays in English.

## Product and Interface

| Document                                 | Purpose                                                                             |
| ---------------------------------------- | ----------------------------------------------------------------------------------- |
| [Usage](usage.md)                        | Page and popup translation, site preferences, privacy controls, and troubleshooting |
| [Requirements](requirements.md)          | Product scope and requirements, with a current implementation checkpoint            |
| [UI overview](ui/README.md)              | Entry point for interface documentation and recorded screenshots                    |
| [Popup specification](ui/mockup-spec.md) | Layout, interaction, navigation, and translation states                             |
| [Design system](ui/design-system.md)     | Brand assets, tokens, components, themes, and motion                                |
| [Localization](i18n.md)                  | Interface catalogs, locale resolution, interface-language preference, protocol descriptors, and manifest strings |
| [Media inventory](media/README.md)       | Screenshot/GIF provenance, coverage, and refresh instructions                       |

## Runtime and Data

| Document                                | Purpose                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| [Architecture](architecture.md)         | Responsibilities and execution boundaries                                       |
| [Compatibility](compatibility.md)       | Chromium offscreen hosting, Firefox background hosting, permissions, and frames |
| [Background](background.md)             | Runtime composition and message routing                                         |
| [Content runtime](content.md)           | Document lifecycle and nonvisual page coordinator                               |
| [Page translation](page-translation.md) | Discovery, segmentation, scheduling, rendering, and restoration                 |
| [Bergamot](bergamot.md)                 | Packaged engine, Worker, EngineHost, and queue behavior                         |
| [Models](models.md)                     | Catalog, routes, downloads, persistence, and operation recovery                 |
| [Dictionaries](dictionaries.md)         | Matching, overrides, persistence, and supported application limits              |
| [Protocol](protocol.md)                 | Requests, operations, events, validation, and recovery contracts                |
| [Transport](transport.md)               | Messaging channels, delivery failures, addressing, and retries                  |
| [Testing](testing.md)                   | Suite layout, shared-worker isolation guarantees, and order-independence checks |

## Security and Release

- [Security](security.md): trust boundaries, sender checks, sanitization, and resource verification.
- [Licensing](license.md): application-license decision and third-party distribution obligations.
- [Technical risks](technical-risks.md): accepted limitations, unresolved questions, and verification evidence.
- [Engine-pool measurements](benchmarks/engine-pool-spike.md) and [pivot measurements](benchmarks/pivot-spike.md): dated experiments, not general performance guarantees.

## Reading the Status

Requirements describe intended behavior; an implementation checkpoint identifies current exceptions. Specifications define contracts and constraints. Dated smoke checks and benchmarks establish only the named browser versions, workflows, and fixtures. Current screenshots demonstrate recorded Chromium states, not universal site compatibility or Firefox UI coverage.

When behavior changes, update its owning specification and project state. Keep protocol details in the protocol document, UI rules in the UI specifications, and capture instructions in the media inventory. Follow [AGENTS.md](../AGENTS.md) for contribution rules.
