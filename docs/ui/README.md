# Glyphlet UI documentation

This directory describes the target interface and visual system for the extension.

## Documents

- [Design system](./design-system.md) — brand colors, theme tokens, typography, spacing, component rules, and motion.
- [Popup specification](./mockup-spec.md) — popup layout, language selection, page-translation states, and related flows.

## Status

The specifications are design targets, not screenshots of an implemented interface. The static popup shell is implemented (issue #53, first step): the header, the language bar, and the demo content cards exist in `src/entrypoints/popup/` on the design-token layer in `src/shared/styles/` and the component layer in `src/shared/ui/`. The page-translation workflow (primary action, states, messaging) is not implemented yet. Keep the distinction between the target design and shipped functionality explicit.

There is no reference mockup image in the repository; the previous mockup was removed during the 2026-11 rebranding. The specifications are the authoritative visual references.

The visual identity in this specification follows the current assets in `src/assets/brand/`. If those assets change, update the design tokens and this specification together.
