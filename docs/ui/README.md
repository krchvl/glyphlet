# Glyphlet UI documentation

This directory documents the implemented popup interaction and its visual rules, with planned interactions explicitly identified.

## Documents

- [Design system](./design-system.md) — brand colors, theme tokens, typography, spacing, component rules, and motion.
- [Popup specification](./mockup-spec.md) — popup layout, language selection, page-translation states, and related flows.
- [Usage guide](../usage.md) — translation workflows, automatic offers, site preferences, and resource management.
- [Recorded interface states](../media/README.md) — real Chromium screenshots and GIFs, including page offers and controls in both themes.

## Status

The popup implements side-by-side source and translated text, current-page controls, and menu sections (Settings, Dictionary, Excluded elements, Models, Privacy, About, Help) in `src/entrypoints/popup/` and `src/widgets/`, using design tokens in `src/shared/styles/`. The full-surface current-page screen and its compact launcher live in `src/widgets/page-controls/`, backed by the nonvisual coordinator in `src/content/page-control/`. Side-by-side popup text is not a bilingual webpage rendering mode; page translation has only the Translated mode. Selected-text translation remains planned.

The previous mockup was removed during the 2026-11 rebranding. The media inventory now provides actual implementation captures; it records browser coverage and capture conditions separately from the specifications. It does not establish Firefox or exact minimum-version verification.

The visual identity in this specification follows the current assets in `src/assets/brand/`. If those assets change, update the design tokens and this specification together.
