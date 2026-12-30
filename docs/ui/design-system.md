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

### 4.1. Interface language and localized copy

Every user-visible string in the popup comes from the message catalogs (`../i18n.md`). The interface language follows the browser (`browser.i18n.getUILanguage()`) by default; Settings offers a compact custom select whose System option keeps that behavior and whose other options name each shipped locale in its own language. Changing it re-renders the popup in place and updates `document.documentElement.lang`.

That re-render blocks the main thread while the whole popup is rebuilt, so the change is covered by the full-shell splash (§6.10) and confirmed in the progress island once the splash fades. The Settings section stays open underneath; the confirmation is the only island content that rises above a section panel.

The interface-language select is not the searchable translation-language picker: it lists System and the seven locales by native name, uses the Settings control surface and focus ring, and closes on selection, outside click, or Escape before the Settings section closes. The options open in flow under the trigger rather than in a portal, so they stay inside the popup's clipped surface; opening scrolls the control to the top of the section and the eight compact rows fit the 420 × 440 popup without an inner scrollbar.

A language name that stands alone — a picker row, a chip, a list row in Settings, the info pane's heading, the confirmation in the island — starts with a capital letter. Names inside a sentence keep the case `Intl.DisplayNames` gives them, which is lowercase for Russian, Spanish, French, and Italian. The capitalization belongs to the surface, not to the name (`../i18n.md` §3).

Localized copy must not change the composition rules above. Translated strings expand or contract relative to English, so labels stay on one line where the layout allows it, controls keep their hit areas, and truncation is not used as a substitute for shorter copy. `react/jsx-no-literals` fails the build for a string literal in JSX text, so an untranslated string cannot be added silently.

Translation targets are separate from the interface language: a Russian-speaking user with a German browser interface still selects translation pairs in the language pickers, and changing the interface language does not change them.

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

Active text-model downloads and page preparation use a shared dark capsule at the popup's top center. It uses the dark progress-bar tone and indigo fill, pairs each task with a small animated activity icon, shows known download percentages, and springs wider when concurrent tasks appear. Startup, theme-change and interface-language-change splash progress remains full-shell; the language splash uses the indeterminate bar, because the length of the swap is not known in advance.

The island sits below the menu and section panels, with one exception: while the interface-language confirmation is visible it rises to the raised layer (`--gl-z-island-raised`) so it stays readable over the Settings panel the user changed the language from. It still stays below the full-surface pickers and the splash. The first-run flow sits above the splash layer (`--gl-z-onboarding`), because it covers the popup at a point where the startup splash is still on screen.

### 6.7. Language info pane

The picker's right pane is a quiet, structured summary of the highlighted language:

- Header: language name (18 px, semibold) and native name (secondary text). The heading starts below the picker's top-right close button rather than beside it, so the full pane width goes to the name.
- Specification rows (label–value) under the header: Code (the language tag), Script ("Cyrillic", "Latin", …; omitted when unknown), and On device. Rows are separated by subtle 1px dividers in `--gl-card-border`; values are right-aligned.
- The pane is only ~170 px wide, so translated labels are longer than the space in most locales. A row wraps instead of overflowing: the label keeps the first line when it fits, and a value that does not fit next to it moves to a right-aligned second line. Names and values break inside a word only when a single word is wider than the pane (`Азербайджанский`, `Aserbaidschanisch`).
- The On device value is a status dot plus text, expressing the model lifecycle (`catalog.pairStatuses`): green success dot with "Loaded" (the pair's models are resident in engine memory), yellow warning token with "Installed" (files on disk, not in memory), neutral dot with "Available" (not installed, downloadable; also used while readiness is unknown) or "Downloading…". The dots communicate lifecycle stages, not warnings or success of a user action — this is a deliberate exception to the §3.2 semantic-color rule.
- Installed rows repeat the download date and the on-device size as small secondary meta lines under the rows; not-installed rows add the expected download size. The pane never exposes model identifiers, upstream versions, or download progress.
- List entries: languages whose executable pair is installed carry a small download icon on the right; the icon is decorative (`aria-hidden`).

### 6.8. Popup Page Controls

Page translation has its own full-surface screen beneath the persistent popup header. It covers the text translator with an opaque theme surface instead of expanding an accordion or sharing a scrolling column. The screen uses the existing button, text and semantic tokens. There are no controls injected into websites; active progress uses the shared top-center island (§6.10).

While the page screen is visible, an 18 px white close icon replaces the menu button in the persistent header. The close control uses the same dark IconButton as the menu: a white icon on a transparent idle surface, shared hover/focus fill and accent color, 32 px hit area and keyboard focus indicator. Its accessible name and tooltip are “Hide page controls”. The screen itself begins with a state icon, status heading and site host with a 16 px favicon from the browser tab, followed by independent source/target language selectors, actions and automatic-suggestion exclusions. It has no separate “Page translation” caption or toolbar. Page language selectors reuse the text translator’s LanguageChip: 36 px height, left-aligned label, dropdown chevron with open-state rotation and shared hover/focus styling, using content-surface colors for the current theme. Selectors are disabled while page work is running. The same searchable language picker overlays it, including installed-language markers and pair status in the info pane. Any open language picker hides the popup header and fills the complete 420 × 440 surface; closing it restores the header and focus to the selector. Page preparation and resource downloading progress appear in the shared island (§6.10); translation uses only the status heading and spinner, without a progress bar or percentage. Cancel is explicit. Complete and partial results with applied content share the “Page translated” heading and success styling; a partial result without applied content uses the ready state. Errors and restoration conflicts appear on this screen, with Restore available whenever applied content remains. No engine identifiers or internal errors are displayed.

“Hide” or Escape returns to text translation without cancelling page work. The text translator stays mounted, inert and hidden from assistive technology while covered, preserving its text, result and pending operations. Focus moves to Hide on entry and to the page launcher on dismissal. Hiding page controls restores the header menu button in text mode.

The text translator and the page screen swap with the same push used by the menu and the section views (§7, `mockup-spec.md` §5): the page screen slides in from the right edge over the text translator, which shifts left (−22 %) and dims; hiding reverses it. The screen stays mounted between swaps, so both directions animate, and the island follows the translator's push while the header button morphs in place between the menu and close icons. Opening runs `--gl-duration-menu` (440 ms), closing `--gl-duration-menu-close` (320 ms) on `--gl-ease-menu`; reduced motion removes the transitions.

Text mode retains a centered 320 × 44 px island on the dark header surface, inset 12 px from the content edges. Its 24 px corners, subtle border and soft shadow separate it from the background. One line shows a 26 px state icon, the current tab’s 16 px favicon (globe fallback, with the domain as a tooltip), concise status, abbreviated language pair and a right chevron. The accessible name retains “Page translation”. Working uses a spinner, translated content (including an internal partial result) uses a check and errors use a warning icon. Activating the island opens the page screen; it is not an accordion. When page translation is unavailable for the active page, the island is omitted and occupies no space.

The popup remains 420 × 440. Only the page screen scrolls if its content exceeds the available height; text mode fills the remaining area without an outer scroll. Focus indicators, live status and theme tokens follow the existing shared primitives.

The excluded-elements block below the automatic-translation switch uses the same card treatment as that switch: `--gl-card-bg` surface, `--gl-content-chip-border` border, `--gl-radius-control` corners and 8–12 px inner spacing. Its title uses the 14 px medium row title and its description the 12 px secondary meta text. Rule rows keep the selector on a second line in 12 px secondary text with CSS truncation; the switch and the 32 px danger `IconButton` sit on the row axis. The block introduces no new surface, accent or icon pattern.

The page picker is extension-owned UI rendered inside an open Shadow DOM host on the page, so it cannot use the popup stylesheet. It copies the token values it needs into `:host` (light and `data-theme="dark"` sets) and follows the same rules: accent outlines, `--gl-card-bg` panel with `--gl-radius-card`, `--gl-shadow-popover`, 12–15 px type, `--gl-focus-ring` on keyboard focus, `--gl-error` for the zero-match message and reduced motion respected. The panel is the only interactive surface; the outlines are `pointer-events: none`. Its buttons are the scope pair plus a solid accent Save and a neutral Cancel, with Save directly to the left of Cancel: Save confirms the candidate the panel shows, and a click on the page element confirms it as well, so both paths reach the same exclusion. The panel carries no level buttons; the modifier keys move the selection instead.

### 6.9. Switch

`src/shared/ui/switch/Switch.tsx` is the one component for a setting with exactly two persistent positions — on and off — where the control's own state is the whole meaning. A row in the Dictionary section is its only use today (`mockup-spec.md` §5); anything with more than two positions stays a set of buttons (`§6.1`–`§6.2`), and anything that confirms an action stays an `IconButton`.

- Built on `@headlessui/react` `Switch`, so the control is a real `role="switch"` button with `aria-checked`, keyboard-operable through Space and Enter, and no custom focus or click handling.
- Geometry: a 40×24 track (`--gl-radius-full`, 1px `--gl-content-chip-border` over `--gl-content-chip-bg`) holding an 18px `--gl-white` thumb with a soft shadow, centred 2px inside the track and travelling 16px.
- On state: the track fills `--gl-accent`; the thumb stays `--gl-white`, which is what keeps the position legible in both themes without a second token. The off state is the quiet surface — a switch never uses a semantic color, because "off" is not an error.
- Interaction: hover pulls the border to `--gl-accent`; `:focus-visible` takes `--gl-focus-ring`, the same ring every other control uses.
- Disabled and busy: both dim the control to `opacity: 0.55` and stop it responding — a pending write is `cursor: progress`, a control with nothing to do it is `cursor: default` — and a busy switch additionally carries `aria-busy="true"` and `data-busy`, so a write in flight reads as working rather than broken. The control keeps the position it was given: it never guesses an answer locally, and the caller paints the position the background reported.
- Motion: track color and thumb travel run for `--gl-duration-fast` on `--gl-ease`; the global `prefers-reduced-motion` clamp in `src/shared/styles/base.css` removes them, so the component adds no motion query of its own.
- Label: the accessible name comes from the `label` prop (`aria-label`), phrased as the thing being switched rather than as the action, and the visible row title carries the same words. The switch itself renders no text, so a row's meta line stays the place for counts and directions.


### 6.10. Inline Download Progress

Text-translation download progress appears in the shared top-center progress island. It names the language pair and uses the existing ProgressBar, with a percentage only when the operation reports its total. Unknown totals remain indeterminate. A text translation request in flight for longer than 300 ms appears in the same island with an indeterminate bar. Errors appear in the island with the error color on the icon tile, no progress bar, a description that may wrap to two lines, and `role="alert"`. Every error carries a dismiss button and leaves with a short fade before it is dropped.

The island's one completion report is a finished interface-language change. It uses the success token on the icon tile with a check, no progress bar, `role="status"` without `aria-busy`, and the new language named in its own language. Like an error it has a dismiss button, but unlike an error it hides itself after about two seconds and leaves through the same short fade. While the confirmation is visible the island sits above the Settings panel (`--gl-z-island-raised`), because an open section is the state the user changed the language from; otherwise it stays below the menu and section panels and never covers the overlays or the splash.

Page preparation and resource waiting use the shared progress island (§6.8). Neither workflow creates page notifications.

### 6.11. Theme preview

`ThemePreview` (`src/shared/ui/theme-preview/`) renders a miniature of the popup for one theme preference: the dark header region over the content region with two sample cards. The System variant paints the light composition and folds a dark one over it along the diagonal, so both palettes are visible at once. It is `aria-hidden` and purely presentational; the control around it carries the label.

It is used twice: by the Settings theme cards (`mockup-spec.md` §5) and by the first-run theme step (`mockup-spec.md` §2.7). Both places previously carried their own copy of the same markup; the miniature lives in one place so the two surfaces cannot drift.

## 7. Motion

Motion must communicate a state change or ongoing work.

- Use the static brand asset in Ready, Translated, and Error states.
- During Translating, use the matching animated Glyphlet icon asset from `src/assets/brand/`.
- Stop the animation when the operation ends or is cancelled.
- Screen-level views swap with a push: the incoming view slides over the outgoing one, which shifts aside and dims, while shared chrome (such as the popup header) stays put and its triggering control morphs in place (see `mockup-spec.md` §5 for the popup menu).
- The first-run flow animates each step in from below (opacity and a 14px rise, `--gl-duration-menu` with the menu easing) as it replaces the previous one; the selected radio dot and the tile check pop in. The step animation is keyed to the step, so it runs on arrival only. A step whose illustration sits above a static heading adds 6px under the 36px band, so the loop does not crowd the heading below it. Each step also opens with a small loop illustrating what it sets (the welcome sentence in every shipped language on Welcome, the interface-language question in every shipped language, a light-to-dark wipe, selection bars on Languages, a drawing check); the loops are decorative, run only while their step is mounted, are hidden from assistive technology, and settle on a still frame under reduced motion.
- Respect `prefers-reduced-motion`; do not rely on animation to communicate status.
- Avoid unrelated perpetual motion, bouncing controls, or decorative loops.

## 8. Themes

Glyphlet supports:
- System — follows the browser or operating-system appearance.
- Light — forces the Light tokens.
- Dark — forces the Dark tokens.

System is the default. Both themes use the same component geometry, spacing, and hierarchy. Theme changes must not alter interaction behavior.

The popup ships with the fixed regional composition recorded in `mockup-spec.md` §6: the dark header region is used as-is in every theme, while the light content region is remapped. The resolved preference is applied as a `data-theme="dark"` attribute on the popup document root, and a token-remapping block in `tokens.css` points the content-region tokens (`--gl-content-*`, `--gl-card-*`, `--gl-content-chip-*`, `--gl-content-popover-*`, option hover/selected, search background, the semantic status colors, and the accent itself along with its hover and subtle tones) at the dark primitives. `light` is the token default and needs no attribute; `system` resolves through `prefers-color-scheme` before the attribute is set. Theme switching lives in the popup's Settings section; live verification of the full remap is tracked by `docs/technical-risks.md` Q-12.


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
