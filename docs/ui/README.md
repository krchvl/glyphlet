# Glyphlet UI documentation

This directory describes the target interface and visual system for the extension.

## Documents

- [Design system](./design-system.md) — brand colors, theme tokens, typography, spacing, component rules, and motion.
- [Popup specification](./mockup-spec.md) — popup layout, language selection, page-translation states, and related flows.

## Status

The specifications are design targets, not screenshots of an implemented interface. The popup is implemented through the bilingual shell, the direct text translation flow, and the menu sections (Settings, Models, Privacy, Dictionary, About, Help) in `src/entrypoints/popup/` and `src/widgets/` on the design-token layer in `src/shared/styles/`; the full-surface current-page screen and its compact launcher lives in `src/widgets/page-controls/`, backed by the nonvisual coordinator in `src/content/page-control/`. Keep the distinction between the target design and shipped functionality explicit.

There is no reference mockup image in the repository; the previous mockup was removed during the 2026-11 rebranding. The specifications are the authoritative visual references.

The visual identity in this specification follows the current assets in `src/assets/brand/`. If those assets change, update the design tokens and this specification together.
