# Glyphlet Design System

## 1. Purpose

This document defines the visual rules shared by the popup, settings page, selected-text interface, and page-level controls.

The system is based on the current Glyphlet brand assets in `src/assets/brand/`. The indigo app-icon background is the brand accent; the old mint palette is no longer part of the identity.

Core principles:
- Keep page translation as the primary action.
- Use the indigo accent consistently, not as a full-screen background.
- Keep surfaces neutral and controls compact.
- Preserve the same hierarchy in Light and Dark themes.
- Keep branding recognizable without introducing generic translation imagery.

## 2. Brand foundation

### 2.1. Primary accent

The primary solid accent is `#4D4CEB`, matching the current light brand mark.

Use it for:
- Primary buttons.
- Active controls and selected indicators.
- Links and focus indicators.
- Small emphasis elements.

The app icon uses an indigo gradient. Its current stops are:
- `#6667F6` at 0%.
- `#5252EC` at 34%.
- `#3C40E8` at 68%.
- `#314DF1` at 100%.

The gradient is a brand treatment for the app icon and occasional high-emphasis brand surfaces. Do not apply it to every button, card, border, or the whole popup. Solid `#4D4CEB` is the default UI accent on light surfaces. On the dark palette the accent lightens to `#6867F4`: `#4D4CEB` falls below the 3:1 non-text contrast minimum against the dark surfaces, so tokens.css remaps `--gl-accent` under `data-theme='dark'` exactly like the semantic colors.

### 2.2. Logo variants

Use the approved assets:
- Light app icon: `src/assets/brand/glyphlet-icon-light-vector.svg`.
- Dark app icon: `src/assets/brand/glyphlet-icon-dark-vector.svg`.
- Light brand lockup: `src/assets/brand/glyphlet-brand-light-vector.svg`.
- Dark brand lockup: `src/assets/brand/glyphlet-brand-dark-vector.svg`.
- Animated variants are reserved for the translating state; use the matching theme asset.

Do not redraw, recolor, stretch, or add effects to the brand mark. Use the matching static logo for idle states.

The popup header composes the app-icon asset with the wordmark rendered as HTML text instead of using the brand lockup assets: the lockups carry an opaque canvas rectangle (white or deep navy) and cannot sit on a differently colored surface. Do not treat the HTML wordmark as a substitute for the lockups where a lockup's own canvas color matches the surface.

## 3. Color palette

### 3.1. Core tokens

| Token | Light | Dark |
|---|---|---|
| Background | `#F4F5FB` | `#111321` |
| Surface | `#FFFFFF` | `#191B2B` |
| Secondary surface | `#EEF0FA` | `#22263A` |
| Elevated surface | `#FFFFFF` | `#20243B` |
| Border | `#E2E4F0` | `#30344B` |
| Primary text | `#151624` | `#F7F8FF` |
| Secondary text | `#707286` | `#A5A9C3` |
| Primary accent | `#4D4CEB` | `#6867F4` |
| Accent hover | `#3F3ED1` | `#8B8AF8` |
| Accent subtle | `#ECECFF` | `#28294D` |
| Focus ring | `rgba(77, 76, 235, 0.28)` | `rgba(104, 103, 244, 0.36)` |

The light background matches the current light brand lockup canvas. The dark background matches the current dark brand lockup.

### 3.2. Semantic colors

Semantic colors are independent from the brand accent:

| Meaning | Light | Dark |
|---|---|---|
| Success | `#21865B` | `#55C895` |
| Warning | `#A96A12` | `#E7B45B` |
| Error | `#C33F52` | `#F07A89` |
| Info | `#376FC5` | `#80A9F0` |

Use semantic colors only when communicating the corresponding state. Do not use green to indicate ordinary readiness or local processing unless it conveys a true success state.

### 3.3. Usage rules

- Popup and settings backgrounds use the theme Background token.
- Cards, selectors, and grouped controls use Surface or Secondary surface.
- Primary actions use the solid Primary accent with white text.
- Accent subtle is for selected backgrounds and restrained highlights.
- Avoid large accent-colored panels; keep the accent concentrated around actions and active states.
- Borders should remain subtle and must not be the only indicator of selection or focus.

Popup composition note (2026-11-11): the popup uses a fixed regional layout — a dark header and language bar (dark palette tokens) over a light content area (light palette tokens). Both palettes therefore ship as tokens regardless of theme switching; see `mockup-spec.md` §2.0 and §6.

## 4. Typography

The primary typeface is **Inter**, with a system sans-serif fallback.

| Element | Size | Weight |
|---|---:|---|
| Settings page title | 20–24 px | Semibold |
| Popup heading | 20–22 px | Semibold |
| Section title | 14–16 px | Semibold |
| Body | 13–14 px | Regular |
| Control label | 12–13 px | Medium |
| Caption | 11–12 px | Regular |
| Button | 13–14 px | Semibold |

Keep popup copy short. Do not use large marketing-style headings inside the extension.

## 5. Geometry and spacing

### 5.1. Radius

| Component | Radius |
|---|---:|
| Small icon button | 8 px |
| Input / select | 10 px |
| Button | 10–12 px |
| Card | 12–14 px |
| Popup shell | 16–20 px |
| Settings panel | 14–16 px |

### 5.2. Spacing

Use a 4 px base scale:

| Token | Value |
|---|---:|
| `space-1` | 4 px |
| `space-2` | 8 px |
| `space-3` | 12 px |
| `space-4` | 16 px |
| `space-5` | 20 px |
| `space-6` | 24 px |
| `space-8` | 32 px |

Use 12–20 px for separation between major popup groups. Keep individual controls compact and aligned.

## 6. Components

### 6.1. Primary button

- Uses the Primary accent background and contrasting text.
- Is the most prominent control in the popup.
- Has visible hover, focus, active, loading, and disabled states.
- Does not change width between Ready, Translating, Translated, and Error states.

### 6.2. Secondary button

- Uses a neutral or transparent background.
- Uses a subtle border when its boundary is needed.
- Must not visually compete with the primary page-translation action.

The `danger` variant is the secondary geometry for destructive row actions (the Models section's Delete): neutral at rest, and on hover the background fills with `--gl-error` at 12%, the border at 40%, and the label turns `--gl-error`. It confirms a destructive action without competing with the primary page-translation action.

### 6.3. Language selectors

- Use the Secondary surface background.
- Display a short label and the current value.
- Support searchable language selection.
- Keep source and target selectors visually balanced.
- Show a swap control only when both source and target are explicit languages; hide or disable it while the source is Auto-detect.

### 6.4. Cards and panels

- Use neutral theme surfaces and subtle borders.
- Group related information rather than wrapping every control in its own card.
- Avoid prominent shadows and decorative glass effects.

### 6.5. Icons

Use a consistent simple line-icon set. Keep stroke widths and optical sizes consistent. An icon-only control must have an accessible name and a tooltip where its meaning is not obvious.

### 6.6. Progress bar

- Indeterminate loading indicator: an accent segment sliding along a subtle track; no percentages or stage counts.
- Track uses the subtle accent of the matching surface tone (`--gl-accent-subtle` on light, `--gl-accent-subtle-dark` on dark); the segment uses the Primary accent.
- Purely decorative: the component is hidden from assistive tech, and the container owns the status semantics (`role="status"`, `aria-busy`).
- Under `prefers-reduced-motion` the sliding segment is replaced by a static full-width fill.

### 6.7. Language info pane

The picker's right pane is a quiet, structured summary of the highlighted language:

- Header: language name (large) and native name (secondary text).
- Specification rows (label–value) under the header: Code (the language tag), Script ("Cyrillic", "Latin", …; omitted when unknown), and On device. Rows are separated by subtle 1px dividers in `--gl-card-border`; values are right-aligned.
- The On device value is a status dot plus text, expressing the model lifecycle (`catalog.pairStatuses`): green success dot with "Loaded" (the pair's models are resident in engine memory), yellow warning token with "Installed" (files on disk, not in memory), neutral dot with "Available" (not installed, downloadable; also used while readiness is unknown) or "Downloading…". The dots communicate lifecycle stages, not warnings or success of a user action — this is a deliberate exception to the §3.2 semantic-color rule.
- Installed rows repeat the download date and the on-device size as small secondary meta lines under the rows; not-installed rows add the expected download size. The pane never exposes model identifiers, upstream versions, or download progress.
- List entries: languages whose executable pair is installed carry a small download icon on the right; the icon is decorative (`aria-hidden`).

### 6.8. Page banner status pill

The page banner keeps its full card at all times; notifications are status pills on the same top-center anchor (`--gl-radius-full`, `--gl-card-bg`, `--gl-shadow-popover`):

- Progress: while the translation work runs (`preparing`, `downloading`, `translating`), a pill renders below the banner — accent spinner icon plus the phase status text, no controls. During `translating`, the pill's 1px border fills with the accent color from its bottom center toward both edges and up the sides, following the page controller's settled/outstanding progress; the fill is a smooth determinate outline, not a second spinner. The banner hides its disabled phase button and status line while the pill carries the message, keeping Cancel (preparation and translation) and Close; the pill's anchor follows the banner's measured height.
- Confirmation: the same look reports completed actions — a plain `--gl-info` icon for `Never translate <language>.` / `Hidden for this site.` after the banner hides, and the `--gl-success` icon for `Original page restored.` below the banner while it stays visible. Pills carry no close control and no undo; they auto-dismiss (~5 s) and leave through a short exit animation.

The translated and translation-partial banner states render actions only — no status line (product decision, 2026-11-21); restore conflicts, errors, and the unsupported-pair warning keep theirs.

### 6.9. Switch

`src/shared/ui/switch/Switch.tsx` is the one component for a setting with exactly two persistent positions — on and off — where the control's own state is the whole meaning. A row in the Dictionary section is its only use today (`mockup-spec.md` §5); anything with more than two positions stays a set of buttons (`§6.1`–`§6.2`), and anything that confirms an action stays an `IconButton`.

- Built on `@headlessui/react` `Switch`, so the control is a real `role="switch"` button with `aria-checked`, keyboard-operable through Space and Enter, and no custom focus or click handling.
- Geometry: a 40×24 track (`--gl-radius-full`, 1px `--gl-content-chip-border` over `--gl-content-chip-bg`) holding an 18px `--gl-white` thumb with a soft shadow, centred 2px inside the track and travelling 16px.
- On state: the track fills `--gl-accent`; the thumb stays `--gl-white`, which is what keeps the position legible in both themes without a second token. The off state is the quiet surface — a switch never uses a semantic color, because "off" is not an error.
- Interaction: hover pulls the border to `--gl-accent`; `:focus-visible` takes `--gl-focus-ring`, the same ring every other control uses.
- Disabled and busy: both dim the control to `opacity: 0.55` and stop it responding — a pending write is `cursor: progress`, a control with nothing to do it is `cursor: default` — and a busy switch additionally carries `aria-busy="true"` and `data-busy`, so a write in flight reads as working rather than broken. The control keeps the position it was given: it never guesses an answer locally, and the caller paints the position the background reported.
- Motion: track color and thumb travel run for `--gl-duration-fast` on `--gl-ease`; the global `prefers-reduced-motion` clamp in `src/shared/styles/base.css` removes them, so the component adds no motion query of its own.
- Label: the accessible name comes from the `label` prop (`aria-label`), phrased as the thing being switched rather than as the action, and the visible row title carries the same words. The switch itself renders no text, so a row's meta line stays the place for counts and directions.

Page banner pills reuse the §3 tokens and never expose model identifiers or progress numbers. Reduced motion replaces the spinner and the pill enter/exit with instant swaps (§7).

### 6.10. Popup model-download pill

While the popup waits for a translation model, a pill reports the download on the bottom-center anchor of the translation view, floating over the cards without changing the popup's fixed height:

- It names the language pair in the user's language names — `Downloading English → Russian…` — and never the model identifier.
- A 3px `ProgressBar` under the line shows determinate progress when the operation reports a total size; the percentage sits at the end of the line in tabular figures. Without a total the bar stays indeterminate and no percentage is shown.
- The accent spinner, pill surface (`--gl-radius-full`, `--gl-card-bg`, `--gl-shadow-popover`) and enter animation reuse the banner pill's visual language; the dark theme gets the dark accent track for the bar.
- The pill has no close control and no controls at all: it disappears when the download settles or the request is abandoned. It uses `role="status"` with a polite live region; the percentage is decorative for assistive technology and the bar carries the progressbar value.
- This is the deliberate exception to the "no numeric download progress" rule (§6.7, `mockup-spec.md` §7): a model download is otherwise invisible in the popup, and the user asked for progress here. It remains the only surface that shows it.

## 7. Motion

Motion must communicate a state change or ongoing work.

- Use the static brand asset in Ready, Translated, and Error states.
- During Translating, use the matching animated Glyphlet icon asset from `src/assets/brand/`.
- Stop the animation when the operation ends or is cancelled.
- Screen-level views swap with a push: the incoming view slides over the outgoing one, which shifts aside and dims, while shared chrome (such as the popup header) stays put and its triggering control morphs in place (see `mockup-spec.md` §5 for the popup menu).
- Respect `prefers-reduced-motion`; do not rely on animation to communicate status.
- Avoid unrelated perpetual motion, bouncing controls, or decorative loops.

## 8. Themes

Glyphlet supports:
- System — follows the browser or operating-system appearance.
- Light — forces the Light tokens.
- Dark — forces the Dark tokens.

System is the default. Both themes use the same component geometry, spacing, and hierarchy. Theme changes must not alter interaction behavior.

The popup ships with the fixed regional composition recorded in `mockup-spec.md` §6: the dark header region is used as-is in every theme, while the light content region is remapped. The resolved preference is applied as a `data-theme="dark"` attribute on the popup document root, and a token-remapping block in `tokens.css` points the content-region tokens (`--gl-content-*`, `--gl-card-*`, `--gl-content-chip-*`, `--gl-content-popover-*`, option hover/selected, search background, and the semantic status colors) at the dark primitives. `light` is the token default and needs no attribute; `system` resolves through `prefers-color-scheme` before the attribute is set. Theme switching lives in the popup's Settings section; live verification of the full remap is tracked by `docs/technical-risks.md` Q-12.

The page banner (the "Translate?" toast) uses the same preference: the resolved theme is applied as a `data-theme` attribute on the banner's shadow wrapper, which activates the same token-remapping block inside its shadow DOM. `system` follows `prefers-color-scheme` live, and a preference change while the banner is visible applies immediately. The banner sits fully on a theme surface, so unlike the popup it also takes the dark accent, accent hover and focus ring from the §3.1 table; the dark remap therefore points `--gl-accent`, `--gl-accent-hover` and `--gl-focus-ring` at their dark values as well. The dark chip and option hover backgrounds point at the dark border token: the dark secondary and elevated surfaces are nearly identical, so the previous mapping produced an invisible hover on the banner controls and menus.

## 9. Accessibility

- Maintain readable contrast for text and controls.
- Provide visible keyboard focus.
- Do not communicate state through color alone.
- Use semantic labels and accessible names.
- Keep hit targets usable at popup scale.
- Support reduced motion.

## 10. Branding constraints

The current identity is the G-shaped mark with an integrated arrow. The app icon places the white mark on an indigo gradient in Light branding and on a deep navy surface in Dark branding.

Do not reintroduce the former mint palette, the old logo, a generic globe, or unrelated decorative marks. Do not use the logo's gradient as a substitute for neutral surfaces.

Any brand-asset change must be reflected in this document and in `img/popup.svg`.
