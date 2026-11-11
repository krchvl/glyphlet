# Glyphlet Popup Specification

## 1. Status and purpose

This document defines the target popup design. It is not a description of a fully implemented interface.

At the time of this revision, `src/entrypoints/popup/App.tsx` still contains the WXT + React starter screen. The user-facing page-translation trigger is not implemented yet. The mockup below is the design target to implement; it must not be treated as evidence that the UI behavior already exists.

The popup should let a user translate the current page with as few decisions as possible. It must not make the user understand models, engine states, or internal browser architecture.

Reference: [Light and Dark popup mockups](./img/popup.svg).

## 2. Popup information architecture

The popup has one primary job: configure the language pair and start or restore page translation.

### 2.1. Header

Contains:
- Glyphlet app icon and wordmark.
- Settings button.

Use the current theme-specific brand icon. The header must remain compact; do not add a tab bar or product navigation to the popup.

### 2.2. Page-translation heading

Use a short heading such as **Translate this page** and a concise supporting line. The current tab is the translation target; avoid exposing technical context or model information.

### 2.3. Language pair

Display two selectors:
- **From** — defaults to **Auto-detect**.
- **To** — uses the saved target language.

Requirements:
- Both selectors open a searchable language list.
- Display readable language names; show language codes only when needed to distinguish entries.
- Persist the target language across sessions.
- Keep Auto-detect available as a source-language option.
- Show a swap control only when the source is an explicit language. Do not imply that Auto-detect is a language that can be swapped.
- Do not download a model merely because a language preference changes.

### 2.4. Primary action

The main button acts on the current page:
- Original page — **Translate page**.
- Translation in progress — **Translating…**; prevent duplicate starts and offer cancellation when the operation supports it.
- Translated page — **Restore original**.
- Recoverable failure — **Try again**.

The action must be visually dominant. Preserve its dimensions and position across states to avoid layout jumps.

### 2.5. Local-processing reassurance

A quiet line near the primary action may state that translation happens on the device. Do not turn this into a large promotional panel or expose engine/model details.

## 3. Popup states

| State | Main action | Supporting UI |
|---|---|---|
| Ready | Translate page | Source and target selectors |
| Translating | Translating… | Animated Glyphlet mark; optional Cancel action |
| Translated | Restore original | Concise translated-state label |
| Error | Try again | Human-readable message and recovery action |

### 3.1. Ready

Show the source and target selectors and the primary Translate page button. Use the static brand icon.

### 3.2. Translating

Use the theme-specific animated icon:
- Light: `src/assets/brand/glyphlet-icon-light-vector-animated.svg`.
- Dark: `src/assets/brand/glyphlet-icon-dark-vector-animated.svg`.

The animation is a visual indicator, not a progress measurement. Do not invent percentages, elapsed time, segment counts, or technical stages. Keep the language pair visible and prevent duplicate requests.

### 3.3. Translated

Change the primary action to Restore original. Keep the selected target language visible. Reopening the popup on the same tab must reflect the actual page state.

### 3.4. Error

Display a concise message that explains what the user can do next. Do not expose stack traces, internal error codes, WASM status, model IDs, or raw engine errors.

Examples:
- This page cannot be translated.
- This language pair is not available.
- Translation failed. Try again.

## 4. Selected-text translation

Selected-text translation is a separate contextual interaction, not a second tab in the page-translation popup.

Its compact interface may appear near selected text and contain:
- Glyphlet icon and close control.
- Original selected text.
- Translated text.
- Language direction.
- Copy action.

The activation mechanism remains a separate product decision. Do not add an unapproved popup mode switch or imply that the selected-text entry point is already implemented.

## 5. Settings

The settings page is opened from the popup header. It may contain:
- General — theme preference and default target language.
- Languages — language preferences and source detection behavior.
- Translation — user-facing translation preferences.
- Shortcuts — supported keyboard shortcuts.
- About — version, project links, license, and third-party notices.

Do not move model installation, model deletion, WASM diagnostics, or technical download progress into the popup.

## 6. Theme behavior

Support System, Light, and Dark. System is the default. The popup must preserve the same layout and visual hierarchy in both themes.

See `design-system.md` for exact color and component tokens.

## 7. Interaction and privacy constraints

- Page translation is the primary popup action.
- Page content and selected text must remain on-device; do not introduce cloud translation.
- Do not expose model names, WASM, engine internals, or technical download progress.
- Do not trigger model downloads when the user changes a language.
- Avoid history, analytics, telemetry, and unnecessary navigation elements.
- Preserve the user's original page and expose Restore original after a successful translation.

## 8. Mockup interpretation

`img/popup.svg` shows the same Ready state in Light and Dark themes. It is a visual reference for hierarchy, spacing, and color usage, not a pixel-perfect implementation contract. The state table above defines behavior. If implementation constraints require a visual adjustment, update the mockup and specification together.
