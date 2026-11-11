# Glyphlet UI documentation

This directory describes the target interface and visual system for the extension.

## Documents

- [Design system](./design-system.md) — brand colors, theme tokens, typography, spacing, component rules, and motion.
- [Popup specification](./mockup-spec.md) — popup layout, language selection, page-translation states, and related flows.
- [Popup reference](./img/popup.svg) — light and dark popup mockups.

## Status

The mockup is a design specification, not a screenshot of an implemented interface. At the time of this revision, `src/entrypoints/popup/App.tsx` still contains the WXT + React starter screen; the user-facing translation trigger has not been implemented. Keep the distinction between the target design and shipped functionality explicit.

The visual identity in this specification follows the current assets in `src/assets/brand/`. If those assets change, update the design tokens and reference mockup together.
